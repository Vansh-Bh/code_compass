import { promises as fs } from "fs";
import os from "os";
import path from "path";
import * as tar from "tar";
import { db } from "@/lib/db/client";
import { repos, repoFiles, jobs, symbols } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { classifyFile } from "@/lib/ingest/classify";
import { detectLanguage, parseSource, initTreeSitter } from "@/lib/parser/typescript";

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
 * persist to repo_files, and flip statuses. Synchronous — runs inline
 * from the ingest route in dev.
 */
export async function runIngestion(jobId: number) {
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

    const branch = repo.defaultBranch ?? "HEAD";

    // Download the tarball archive (follows GitHub's 302 redirect).
    const res = await fetch(
      `${GITHUB_API}/repos/${repo.owner}/${repo.name}/tarball/${branch}`,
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

    const filePaths = await walkDir(extracted);
    const inserts: { repoId: number; path: string; classification: typeof repoFiles.$inferInsert.classification; size: number }[] = [];
    const sourceCandidates: { path: string; absPath: string }[] = [];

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
      // Phase 3: remember parseable source files for the symbol step below
      // (must run here while the tarball temp dir still exists).
      if (
        classification === "source" &&
        stat.size <= MAX_PARSE_FILE_BYTES &&
        detectLanguage(relPath)
      ) {
        sourceCandidates.push({ path: relPath, absPath: file });
      }
    }

    const pathToFileId = new Map<string, number>();
    if (inserts.length > 0) {
      // Replace any previous file listing for this repo.
      await db.delete(repoFiles).where(eq(repoFiles.repoId, repo.id));
      // .returning gives the ids the parse step needs for symbols.file_id.
      for (let i = 0; i < inserts.length; i += CHUNK) {
        const chunk = await db
          .insert(repoFiles)
          .values(inserts.slice(i, i + CHUNK))
          .returning({ id: repoFiles.id, path: repoFiles.path });
        for (const row of chunk) pathToFileId.set(row.path, row.id);
      }
    }

    // Clear stale symbols regardless of whether any files get stored above —
    // the repo_files delete cascades to symbols, but a repo that flips to zero
    // classified files would otherwise keep old rows.
    await db.delete(symbols).where(eq(symbols.repoId, repo.id));

    // Phase 3: parse every source file into symbols.
    let symbolCount = 0;
    if (sourceCandidates.length > 0 && pathToFileId.size > 0) {
      await initTreeSitter();
      const symbolRows: typeof symbols.$inferInsert[] = [];
      for (const candidate of sourceCandidates) {
        const fileId = pathToFileId.get(candidate.path);
        const lang = fileId === undefined ? null : detectLanguage(candidate.path);
        if (fileId === undefined || !lang) continue;
        try {
          const source = await fs.readFile(candidate.absPath, "utf8");
          for (const sym of parseSource(source, lang)) {
            symbolRows.push({ repoId: repo.id, fileId, ...sym });
          }
        } catch (err) {
          // One malformed/undecodable file must not fail the whole ingestion.
          console.warn(`[ingest] parse failed for ${candidate.path}`, err);
        }
      }
      for (let i = 0; i < symbolRows.length; i += CHUNK) {
        await db.insert(symbols).values(symbolRows.slice(i, i + CHUNK));
      }
      symbolCount = symbolRows.length;
    }

    await db.update(repos).set({ status: "ready" }).where(eq(repos.id, repo.id));
    await setJobStatus(jobId, "done");

    return {
      repo,
      fileCount: inserts.length,
      classifications: countByClassification(inserts),
      symbolCount,
    };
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