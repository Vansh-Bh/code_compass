import { promises as fs } from "fs";
import os from "os";
import { createHash } from "node:crypto";
import { chunkLines } from "@/lib/retrieval/chunk";
import path from "path";
import * as tar from "tar";
import { db } from "@/lib/db/client";
import { repos, repoFiles, jobs, symbols, symbolEdges, fileContents, chunks } from "@/lib/db/schema";
import { github } from "@/lib/mcp/github-client";
import { eq } from "drizzle-orm";
import { classifyFile } from "@/lib/ingest/classify";
import {
  detectLanguage,
  parseSource,
  initTreeSitter,
  type ParsedSymbol,
  type RawEdge,
} from "@/lib/parser/typescript";
import {
  buildFileIndex,
  resolveGraph,
  type FileSymbolIndex,
  type GraphContext,
  type SymbolIdRow,
} from "@/lib/graph/resolve";

const GITHUB_API = "https://api.github.com";

/** Parse guard: skip source files over this size (minified/bundled output). */
const MAX_PARSE_FILE_BYTES = 1024 * 1024;

/** Chunk inserts to stay within Postgres parameter limits. */
const CHUNK = 500;

function githubHeaders(): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(process.env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {}),
  };
}

async function setJobStatus(
  jobId: number,
  status: "running" | "done" | "failed",
  error?: string | null
) {
  await db
    .update(jobs)
    .set({ status, error: error ?? null, updatedAt: new Date() })
    .where(eq(jobs.id, jobId));
}

/** Recursively walk a directory, yielding relative file paths. */
async function walkDir(dir: string): Promise<string[]> {
  const files: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkDir(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Runs a full ingest job: download tarball, extract, classify files,
 * persist a snapshot, and flip statuses. Called by the separate worker.
 */
/** All entry points share a session advisory lock. A dead worker releases it
 * automatically; a replacement worker may then restart the running job. */
export async function runIngestion(jobId: number, fetchMetadata = false) {
  const client = await db.$client.connect();
  let locked = false;
  let lockRepoId: number | undefined;
  try {
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    if (!job || !["pending", "running"].includes(job.status)) return;
    lockRepoId = job.repoId;
    const result = await client.query("SELECT pg_try_advisory_lock(73421, $1) AS locked", [job.repoId]);
    locked = result.rows[0].locked;
    if (!locked) return;
    const [current] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    if (!current || !["pending", "running"].includes(current.status)) return;
    return await executeIngestion(jobId, fetchMetadata);
  } finally {
    try {
      if (locked) await client.query("SELECT pg_advisory_unlock(73421, $1)", [lockRepoId]);
    } finally { client.release(); }
  }
}

async function executeIngestion(jobId: number, fetchMetadata: boolean) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codecompass-"));
  let repoId: number | undefined;
  try {
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    if (!job) throw new Error(`Job ${jobId} not found`);
    repoId = job.repoId;

    const [repo] = await db.select().from(repos).where(eq(repos.id, job.repoId));
    if (!repo) throw new Error(`Repo ${job.repoId} not found`);

    // Mark processing
    await db
      .update(repos)
      .set({ status: "processing" })
      .where(eq(repos.id, repo.id));
    await setJobStatus(jobId, "running");

    if (fetchMetadata) {
      const metadata = await github.getRepository(repo.owner, repo.name);
      await db.update(repos).set(metadata).where(eq(repos.id, repo.id));
      Object.assign(repo, metadata);
    }
    const branch = repo.defaultBranch ?? "HEAD";

    const commitResponse = await fetch(`${GITHUB_API}/repos/${repo.owner}/${repo.name}/commits/${encodeURIComponent(branch)}`, { headers: githubHeaders() });
    if (!commitResponse.ok) throw new Error(`Revision lookup failed: ${commitResponse.status}`);
    const commit = await commitResponse.json();
    if (typeof commit.sha !== "string" || !/^[a-f0-9]{40}$/i.test(commit.sha)) throw new Error("Invalid immutable commit SHA");
    const revision: string = commit.sha.toLowerCase();

    // Download the tarball archive (follows GitHub's 302 redirect).
    const res = await fetch(
      `${GITHUB_API}/repos/${repo.owner}/${repo.name}/tarball/${revision}`,
      { headers: githubHeaders() }
    );
    if (!res.ok) {
      throw new Error(`Tarball download failed: ${res.status} ${res.statusText}`);
    }

    // Extract to a fresh dir, stripping the leading "<owner>-<repo>-<sha>/".
    const extracted = path.join(tmpDir, "src");
    await fs.mkdir(extracted);
    const extractStream = tar.x({ cwd: extracted, strip: 1 });
    const body = res.body;
    if (!body) throw new Error("No response body from GitHub");
    const reader = body.getReader();
    // Pipe the fetch body into tar.x via a single pump loop.
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      await new Promise<void>((resolve, reject) => {
        extractStream.write(value, (err?: Error | null) =>
          err ? reject(err) : resolve()
        );
      });
    }
    await new Promise<void>((resolve, reject) => {
      extractStream.end((err?: Error | null) =>
        err ? reject(err) : resolve()
      );
    });

    const filePaths = (await walkDir(extracted)).sort();
    const retained = new Map<string, string>();
    let retainedBytes = 0;
    // 1 MiB/file and 20 MiB/repo; excluded content is never silently truncated.

    const inserts: { repoId: number; path: string; classification: typeof repoFiles.$inferInsert.classification; size: number }[] = [];
    const sourceCandidates: { path: string; absPath: string; classification: typeof repoFiles.$inferInsert.classification }[] = [];

    for (const file of filePaths) {
      const relPath = path.relative(extracted, file).split(path.sep).join("/");
      const stat = await fs.stat(file);
      const { classification, skip } = classifyFile(relPath, stat.size);
      if (skip) continue;
      inserts.push({
        repoId: repo.id,
        path: relPath,
        classification,
        size: stat.size,
      });
      if (["source", "test", "doc"].includes(classification) && stat.size <= MAX_PARSE_FILE_BYTES
        && retainedBytes + stat.size <= 20 * 1024 * 1024) {
        const bytes = await fs.readFile(file);
        try {
          const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          if (!content.includes("\0")) { retained.set(relPath, content); retainedBytes += bytes.length; }
        } catch { /* Non-UTF-8 files remain in inventory only. */ }
      }
      // Phase 3/4: remember parseable source AND test files for the symbol +
      // graph steps below (must run here while the tarball temp dir exists).
      // Test files are parsed so their imports can anchor `tested_by` edges.
      if (
        (classification === "source" || classification === "test") &&
        stat.size <= MAX_PARSE_FILE_BYTES &&
        detectLanguage(relPath)
      ) {
        sourceCandidates.push({ path: relPath, absPath: file, classification });
      }
    }

    return await db.transaction(async (tx) => {
      const pathToFileId = new Map<string, number>();
      await tx.delete(repoFiles).where(eq(repoFiles.repoId, repo.id));
      if (inserts.length > 0) {
        // .returning gives the ids the parse step needs for symbols.file_id.
        for (let i = 0; i < inserts.length; i += CHUNK) {
          const chunk = await tx
            .insert(repoFiles)
            .values(inserts.slice(i, i + CHUNK))
            .returning({ id: repoFiles.id, path: repoFiles.path });
          for (const row of chunk) pathToFileId.set(row.path, row.id);
        }
      }

      // Clear stale symbols regardless of whether any files get stored above —
      // the repo_files delete cascades to symbols, but a repo that flips to zero
      // classified files would otherwise keep old rows.
      await tx.delete(symbols).where(eq(symbols.repoId, repo.id));

      // Phase 3/4: parse every source + test file into symbols and raw edges.
      interface ParsedFile {
        fileId: number;
        path: string;
        classification: string;
        symbols: ParsedSymbol[];
        edges: RawEdge[];
      }
      const parsedFiles: ParsedFile[] = [];
      const symbolRows: typeof symbols.$inferInsert[] = [];

      if (sourceCandidates.length > 0 && pathToFileId.size > 0) {
        await initTreeSitter();
        for (const candidate of sourceCandidates) {
          const fileId = pathToFileId.get(candidate.path);
          const lang = fileId === undefined ? null : detectLanguage(candidate.path);
          if (fileId === undefined || !lang) continue;
          try {
            const source = await fs.readFile(candidate.absPath, "utf8");
            const { symbols: syms, edges } = parseSource(source, lang);
            if (syms.length === 0 && edges.length === 0) continue;
            parsedFiles.push({
              fileId,
              path: candidate.path,
              classification: candidate.classification,
              symbols: syms,
              edges,
            });
            for (const sym of syms) {
              // Positions and export metadata only live for this graph build.
              const { name, type, lineStart, lineEnd, language } = sym;
              symbolRows.push({ repoId: repo.id, fileId, name, type, lineStart, lineEnd, language });
            }
          } catch (err) {
            // One malformed/undecodable file must not fail the whole ingestion.
            console.warn(`[ingest] parse failed for ${candidate.path}`, err);
          }
        }
      }

      // Insert symbols, capturing ids (the graph step needs them). Chunk order
      // matches symbolRows order, so the returned ids align with parsedFiles.
      const symbolIds: number[] = [];
      for (let i = 0; i < symbolRows.length; i += CHUNK) {
        const chunk = await tx
          .insert(symbols)
          .values(symbolRows.slice(i, i + CHUNK))
          .returning({ id: symbols.id });
        for (const row of chunk) symbolIds.push(row.id);
      }
      const symbolCount = symbolRows.length;

      const retrievalRows: typeof chunks.$inferInsert[] = [];
      const inventoryByPath = new Map(inserts.map((file) => [file.path, file]));
      const parsedByPath = new Map(parsedFiles.map((file) => [file.path, file]));
      let symbolOffset = 0;
      const idsByPath = new Map<string, number[]>();
      for (const file of parsedFiles) {
        idsByPath.set(file.path, symbolIds.slice(symbolOffset, symbolOffset + file.symbols.length));
        symbolOffset += file.symbols.length;
      }
      for (const [filePath, content] of retained) {
        const fileId = pathToFileId.get(filePath)!;
        await tx.insert(fileContents).values({ fileId, revision, content,
          contentHash: createHash("sha256").update(content).digest("hex") });
        const file = parsedByPath.get(filePath);
        const inventory = inventoryByPath.get(filePath)!;
        // Whole-file windows preserve comments/module context and support other languages.
        for (const chunk of chunkLines(content)) retrievalRows.push({ repoId: repo.id, fileId,
          revision, sourceType: inventory.classification === "doc" ? "doc" : "source", ...chunk });
        for (let i = 0; i < (file?.symbols.length ?? 0); i++) {
          const symbol = file!.symbols[i];
          if (symbol.type === "import") continue;
          for (const chunk of chunkLines(content, symbol.lineStart, symbol.lineEnd)) retrievalRows.push({
            repoId: repo.id, fileId, symbolId: idsByPath.get(filePath)![i], revision, sourceType: "symbol", ...chunk });
        }
      }
      for (let i = 0; i < retrievalRows.length; i += CHUNK) await tx.insert(chunks).values(retrievalRows.slice(i, i + CHUNK));

      // Phase 4: resolve raw edges (names + import paths) into symbol_edges.
      // Unexpected graph failures fail the job; unresolved references are normal.
      let edgeCount = 0;
      try {
        if (parsedFiles.length > 0) {
          const byFile = new Map<number, FileSymbolIndex>();
          let si = 0;
          for (const pf of parsedFiles) {
            const rows: SymbolIdRow[] = [];
            for (let k = 0; k < pf.symbols.length; k++) {
              rows.push({
                id: symbolIds[si + k],
                ...pf.symbols[k],
              });
            }
            si += pf.symbols.length;
            byFile.set(
              pf.fileId,
              buildFileIndex({
                path: pf.path,
                classification: pf.classification,
                symbols: rows,
                importEdges: pf.edges.filter((e) => e.kind === "import"),
              })
            );
          }
          const ctx: GraphContext = { byFile, pathToFileId };
          const edges = resolveGraph(
            ctx,
            new Map(parsedFiles.map((pf) => [pf.fileId, pf.edges]))
          );
          // A failed later batch must not leave an apparently usable partial graph.
          {
            for (let i = 0; i < edges.length; i += CHUNK) {
              await tx.insert(symbolEdges).values(edges.slice(i, i + CHUNK));
            }
          }
          edgeCount = edges.length;
        }
      } catch (err) {
        throw new Error(`Graph step failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
      }

      await tx.update(repos).set({ status: "ready", analyzedRevision: revision }).where(eq(repos.id, repo.id));
      await tx.update(jobs).set({ status: "done", error: null, updatedAt: new Date() }).where(eq(jobs.id, jobId));

      return {
        repo,
        fileCount: inserts.length,
        classifications: countByClassification(inserts),
        symbolCount,
        edgeCount,
        revision,
        retainedFileCount: retained.size,
        chunkCount: retrievalRows.length,
      };
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setJobStatus(jobId, "failed", message);
    if (repoId) {
      await db
        .update(repos)
        .set({ status: "failed" })
        .where(eq(repos.id, repoId));
    }
    throw err;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

function countByClassification(rows: { classification: string }[]) {
  const counts: Record<string, number> = {};
  for (const r of rows) {
    counts[r.classification] = (counts[r.classification] ?? 0) + 1;
  }
  return counts;
}
