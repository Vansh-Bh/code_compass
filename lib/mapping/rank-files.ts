import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repos } from "@/lib/db/schema";
import { searchSimilar } from "@/lib/embeddings/search";
import { classifyCorpus } from "@/lib/retrieval/policy";
import { searchKeywords, type KeywordResult } from "@/lib/retrieval/search";
import { findHistory } from "./history";
import { issuePathReferences, matchPathReferences } from "./path-references";

const weights = { retrieval: 0.7, graph: 0.2, history: 0.1 };
const noise = new Set("about after also been before being could describe does from have here into issue just more only please should some than that their them there these they this using very want what when where which while will with would your".split(" "));

export async function rankFiles(repoId: number, issue: { title: string; body: string | null }, options: {
  limit?: number;
  semantic?: boolean;
  checkout?: string;
  expectedRevision?: string;
} = {}) {
  const limit = options.limit ?? 10;
  if (!Number.isSafeInteger(repoId) || repoId < 1 || repoId > 2147483647 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new RangeError("Repository ID must be positive and limit must be 1–50");
  }
  const [snapshot] = await db.select({ revision: repos.analyzedRevision, owner: repos.owner, name: repos.name,
    defaultBranch: repos.defaultBranch }).from(repos).where(eq(repos.id, repoId));
  const revision = snapshot?.revision;
  if (!revision) throw new Error("Ingest this repository before ranking issue files");
  if (options.expectedRevision && revision !== options.expectedRevision) {
    throw new Error(`Expected ingested revision ${options.expectedRevision}, found ${revision}`);
  }

  const clean = (text: string) => text.replace(/https?:\/\/[^\s<>)]+/g, " ").trim();
  const title = clean(issue.title);
  const body = clean(issue.body ?? "");
  const titleTerms = (title.match(/[A-Za-z][A-Za-z0-9_]{3,}/g) ?? [])
    .map(term => term.toLowerCase()).filter(term => !noise.has(term));
  const bodyTerms = (body.slice(0, 1500).match(/[A-Za-z][A-Za-z0-9_]{3,}/g) ?? [])
    .map(term => term.toLowerCase()).filter(term => !noise.has(term));
  const terms = [...new Set([...titleTerms, ...bodyTerms])].slice(0, 12).map(term => term.slice(0, 60));
  const query = options.semantic ? `${title}\n${body}`.trim().slice(0, 1000) : terms.join(" OR ");
  const identifiers = [...new Set((title.match(/\b[A-Za-z][A-Za-z0-9_]*\b/g) ?? [])
    .filter(word => /[a-z][A-Z]/.test(word) && word.length <= 60).map(word => word.toLowerCase()))].slice(0, 6);
  const references = issuePathReferences(issue, snapshot);
  const [focused, hits, history] = await Promise.all([
    !options.semantic && identifiers.length ? searchKeywords(identifiers.join(" OR "), repoId, 25, { webQuery: true }) : [],
    options.semantic ? searchSimilar(query, repoId, 50) : searchKeywords(query, repoId, 50, { webQuery: true }),
    options.checkout ? findHistory(options.checkout, revision, [...new Set(titleTerms)].slice(0, 6)) : new Map<string, string[]>(),
  ]);
  const passagesByPriority = [...focused, ...hits];
  if (passagesByPriority.some(hit => hit.revision !== revision)) throw new Error("Repository snapshot changed while ranking. Retry the request.");

  const passages = new Map<string, KeywordResult>();
  for (const hit of passagesByPriority) {
    if ((options.semantic && hit.score <= 0) || passages.has(hit.path)) continue;
    passages.set(hit.path, hit);
  }
  const pathList = (paths: string[]) => sql`SELECT jsonb_array_elements_text(${JSON.stringify(paths)}::jsonb)`;
  const eligiblePath = (path: string, classification: string, header: string) =>
    !["generated", "reference"].includes(classifyCorpus(path, classification, header)) && !["asset", "build"].includes(classification);

  return db.transaction(async tx => {
    const [current] = await tx.select({ revision: repos.analyzedRevision }).from(repos).where(eq(repos.id, repoId));
    if (current?.revision !== revision) throw new Error("Repository snapshot changed while ranking. Retry the request.");

    const exact = references.filter(reference => reference.includes("/")).map(reference => reference.replace(/^\.\//, ""));
    const basenames = references.filter(reference => !reference.includes("/"));
    const { rows: referencedFiles } = references.length ? await tx.execute(sql`
      SELECT f.path, f.classification, left(c.content, 512) AS header
      FROM repo_files f LEFT JOIN file_contents c ON c.file_id = f.id AND c.revision = ${revision}
      WHERE f.repo_id = ${repoId} AND (f.path IN (${pathList(exact)})
        ${basenames.length ? sql`OR regexp_replace(f.path, '^.*/', '') IN (${pathList(basenames)})` : sql``})
    `) : { rows: [] };
    const pathReferences = matchPathReferences(references, referencedFiles.map(row => String(row.path)));
    for (const row of referencedFiles) {
      if (!eligiblePath(String(row.path), String(row.classification), String(row.header ?? ""))) pathReferences.delete(String(row.path));
    }
    const retrievedPaths = [...new Set([...pathReferences.keys(), ...passages.keys()])];
    const retrieval = new Map(retrievedPaths.map((path, index) => [
      path, options.semantic ? (pathReferences.has(path) ? 1 : Math.min(1, passages.get(path)!.score)) : 1 / (1 + index / 4),
    ]));
    // Leave room in the first results for files discovered through graph edges.
    const seeds = retrievedPaths.slice(0, 3);
    const distance = new Map<string, number>();
    const visited = new Set(seeds);
    let frontier = seeds;
    for (let hop = 1; hop <= 2 && frontier.length; hop++) {
      const { rows } = await tx.execute(sql`
        WITH frontier AS (
          SELECT s.id FROM repo_files f JOIN symbols s ON s.file_id = f.id AND s.repo_id = f.repo_id
          WHERE f.repo_id = ${repoId} AND f.path IN (${pathList(frontier)})
        ), neighbors AS (
          SELECT e.to_symbol_id AS id FROM frontier JOIN symbol_edges e ON e.from_symbol_id = frontier.id
          UNION
          SELECT e.from_symbol_id AS id FROM frontier JOIN symbol_edges e ON e.to_symbol_id = frontier.id
        )
        SELECT DISTINCT f.path FROM neighbors JOIN symbols s ON s.id = neighbors.id AND s.repo_id = ${repoId}
        JOIN repo_files f ON f.id = s.file_id AND f.repo_id = s.repo_id
        WHERE f.path NOT IN (${pathList([...visited])})
        ORDER BY f.path LIMIT 120
      `);
      frontier = rows.map(row => String(row.path));
      for (const path of frontier) {
        visited.add(path);
        distance.set(path, hop);
      }
    }

    const paths = [...new Set([...retrievedPaths, ...distance.keys(), ...history.keys()])];
    const { rows } = paths.length ? await tx.execute(sql`
      SELECT f.path, f.classification, left(c.content, 512) AS header
      FROM repo_files f LEFT JOIN file_contents c ON c.file_id = f.id AND c.revision = ${revision}
      WHERE f.repo_id = ${repoId} AND f.path IN (${pathList(paths)})
    `) : { rows: [] };
    const candidates = rows.flatMap(row => {
      const path = String(row.path);
      const classification = String(row.classification);
      if (!eligiblePath(path, classification, String(row.header ?? ""))) return [];
      const graphHops = distance.get(path) ?? null;
      const priorCommits = history.get(path) ?? [];
      const components = {
        retrieval: retrieval.get(path) ?? 0, graph: graphHops ? 1 / graphHops : 0,
        history: Math.min(1, priorCommits.length / 3),
      };
      const score = weights.retrieval * components.retrieval + weights.graph * components.graph + weights.history * components.history;
      const passage = passages.get(path);
      const evidence = passage ? { lineStart: passage.lineStart, lineEnd: passage.lineEnd, score: passage.score } : null;
      return [{ path, score, components, graphHops, priorCommits, evidence, pathReference: pathReferences.get(path) ?? null }];
    });
    candidates.sort((a, b) => b.score - a.score || Number(Boolean(b.pathReference)) - Number(Boolean(a.pathReference))
      || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const eligible = new Set(candidates.map(candidate => candidate.path));
    const retrievalBaseline = [...retrieval.keys()].filter(path => eligible.has(path)).slice(0, limit);
    return { repoId, revision, method: options.semantic ? "semantic" : "keyword", historyEnabled: Boolean(options.checkout),
      weights, files: candidates.slice(0, limit), retrievalBaseline };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
