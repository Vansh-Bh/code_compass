import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repoFiles, repos, symbols } from "@/lib/db/schema";
import { searchSimilar } from "@/lib/embeddings/search";
import { getNeighbors } from "@/lib/graph/traverse";
import { commitSubject } from "@/lib/mapping/history";
import { rankFiles } from "@/lib/mapping/rank-files";
import { searchKeywords } from "@/lib/retrieval/search";
import { UnderstandingError } from "@/lib/understanding/error";
import { excerpt } from "./excerpt";
import type { Evidence } from "./types";

type Snapshot = { id: number; analyzedRevision: string | null };
type Passage = { path: string; lineStart: number; content: string; symbolId: number | null };
const MAX_PASSAGES = 6;
const questionWords = new Set("about answer anything could does example explain from have help here how into know like more much please should tell that their them there these this want what when where which who will with work would your".split(" "));

function contextTerms(text: string) {
  return (text.match(/[\p{L}_][\p{L}\p{N}_]{2,}/gu) ?? [])
    .map(term => term.toLowerCase().slice(0, 60)).filter(term => !questionWords.has(term));
}

export function snapshotChanged() {
  return new UnderstandingError("The indexed snapshot changed. Reload and try again.", 409);
}

export async function assembleContext(repo: Snapshot, request:
  | { kind: "issue"; title: string; body: string | null; checkout?: string }
  | { kind: "chat"; question: string; previous: string[]; signal?: AbortSignal },
) {
  const revision = repo.analyzedRevision;
  if (!revision) throw new UnderstandingError("Ingest this repository to use its indexed code.", 409);
  const ranking = request.kind === "issue" ? await rankFiles(repo.id, request, {
    limit: MAX_PASSAGES, expectedRevision: revision, checkout: request.checkout,
  }) : null;
  const focus = [...new Set(contextTerms(request.kind === "issue" ? request.title : request.question))].slice(0, 12);
  let hits: Passage[] = [];
  if (request.kind === "chat") {
    const tokens = [...new Set([...focus, ...request.previous.slice(-1).flatMap(contextTerms)])].slice(0, 12);
    if (!tokens.length) return [];
    const timeout = AbortSignal.timeout(8000);
    const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;
    const [keyword, semantic] = await Promise.all([
      searchKeywords(tokens.join(" OR "), repo.id, 12, { webQuery: true }),
      searchSimilar(request.question, repo.id, 10, undefined, { signal }).catch(() => []),
    ]);
    request.signal?.throwIfAborted();
    const candidates = [...keyword, ...semantic.filter(hit => hit.score > 0)];
    if (candidates.some(item => item.revision !== revision)) throw snapshotChanged();
    const unique = new Map<string, Passage>();
    for (const hit of candidates) {
      if (!unique.has(hit.path)) unique.set(hit.path, hit);
    }
    hits = [...unique.values()].slice(0, MAX_PASSAGES);
  }

  const evidence = await db.transaction(async tx => {
    const [current] = await tx.select({ revision: repos.analyzedRevision }).from(repos).where(eq(repos.id, repo.id));
    if (current?.revision !== revision) throw snapshotChanged();
    if (ranking?.files.length) {
      const paths = ranking.files.map(file => ({ path: file.path, preferred: file.evidence?.lineStart ?? null }));
      const { rows } = await tx.execute(sql`
        SELECT f.path, c.line_start, c.content, c.symbol_id
        FROM jsonb_array_elements(${JSON.stringify(paths)}::jsonb) WITH ORDINALITY AS wanted(value, ordinality)
        JOIN repo_files f ON f.repo_id = ${repo.id} AND f.path = (wanted.value->>'path')
        CROSS JOIN LATERAL (
          SELECT line_start, content, symbol_id FROM chunks c
          WHERE c.repo_id = ${repo.id} AND c.file_id = f.id AND c.revision = ${revision}
          ORDER BY (c.line_start = (wanted.value->>'preferred')::integer) DESC NULLS LAST,
            CASE WHEN wanted.value->>'preferred' IS NULL THEN c.symbol_id IS NULL ELSE false END, c.line_start, c.id LIMIT 1
        ) c ORDER BY wanted.ordinality
      `);
      hits = rows.map(row => ({ path: String(row.path), lineStart: Number(row.line_start), content: String(row.content),
        symbolId: row.symbol_id === null ? null : Number(row.symbol_id) }));
    }
    const evidence: Evidence[] = [];
    const seeds = [];
    for (const hit of hits) {
      const source = excerpt(hit.content, hit.lineStart, undefined, undefined, focus);
      if (!source) continue;
      const [symbol] = await tx.select({
        id: symbols.id, symbol: symbols.name, lineStart: symbols.lineStart, lineEnd: symbols.lineEnd,
      }).from(symbols).innerJoin(repoFiles, eq(repoFiles.id, symbols.fileId))
        .where(and(eq(symbols.repoId, repo.id), eq(repoFiles.repoId, repo.id), eq(repoFiles.path, hit.path),
          sql`${symbols.type} != 'import'`, hit.symbolId ? eq(symbols.id, hit.symbolId) :
            sql`${symbols.lineStart} <= ${source.lineEnd} AND ${symbols.lineEnd} >= ${source.lineStart}`))
        .orderBy(sql`(lower(${symbols.name}) IN (SELECT jsonb_array_elements_text(${JSON.stringify(focus)}::jsonb))) DESC`,
          sql`${symbols.lineEnd} - ${symbols.lineStart}`, symbols.id).limit(1);
      evidence.push({ id: `E${evidence.length + 1}`, kind: "source", path: hit.path, ...source, symbol: symbol?.symbol });
      if (symbol) seeds.push({ ...symbol, path: hit.path });
    }
    const seen = new Set<string>();
    for (const seed of seeds.slice(0, 3)) {
      const neighbors = await getNeighbors(seed.id, { repoId: repo.id, limit: 3, database: tx });
      for (const neighbor of neighbors) {
        const related = { path: neighbor.path, lineStart: neighbor.lineStart, lineEnd: neighbor.lineEnd, symbol: neighbor.name };
        const center = { path: seed.path, lineStart: seed.lineStart, lineEnd: seed.lineEnd, symbol: seed.symbol };
        const [from, to] = neighbor.direction === "out" ? [center, related] : [related, center];
        const pair = neighbor.direction === "out" ? [seed.id, neighbor.id] : [neighbor.id, seed.id];
        const key = JSON.stringify([...pair, neighbor.edgeType]);
        if (seen.has(key)) continue;
        seen.add(key);
        evidence.push({ id: `E${evidence.length + 1}`, kind: "relationship", from, to, relation: neighbor.edgeType });
      }
    }
    return evidence;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  if (request.kind === "issue" && request.checkout && ranking) {
    const pathsByCommit = new Map<string, string[]>();
    for (const file of ranking.files) {
      for (const sha of file.priorCommits) pathsByCommit.set(sha, [...(pathsByCommit.get(sha) ?? []), file.path]);
    }
    for (const [sha, paths] of [...pathsByCommit].slice(0, 3)) {
      const subject = await commitSubject(request.checkout, sha);
      evidence.push({ id: `E${evidence.length + 1}`, kind: "commit", sha, subject, paths });
    }
  }
  return evidence;
}
