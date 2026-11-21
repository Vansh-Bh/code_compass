import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repoFiles, repos } from "@/lib/db/schema";
import type { PREvidence } from "@/lib/issues/pr-evidence";
import type { rankFiles } from "./rank-files";

export function measureRanking(paths: string[], relevant: ReadonlySet<string>, limit: number) {
  const top = [...new Set(paths)].slice(0, limit);
  const first = top.findIndex(path => relevant.has(path));
  const hits = top.filter(path => relevant.has(path)).length;
  return { recall: hits / relevant.size, reciprocalRank: first < 0 ? 0 : 1 / (first + 1), precision: hits / limit };
}

export function meanRanking(rows: ReturnType<typeof measureRanking>[]) {
  if (!rows.length) return null;
  return {
    recall: rows.reduce((sum, row) => sum + row.recall, 0) / rows.length,
    meanReciprocalRank: rows.reduce((sum, row) => sum + row.reciprocalRank, 0) / rows.length,
    precision: rows.reduce((sum, row) => sum + row.precision, 0) / rows.length,
  };
}

export async function evaluateMapping(ranking: Awaited<ReturnType<typeof rankFiles>>, fix: PREvidence, limit: number,
  expectedFiles?: string[]) {
  if (!fix.merged || ranking.revision !== fix.baseSha) throw new Error("Mapping evaluation requires the reviewed PR base revision");
  const changed = fix.files.filter(file => file.status !== "added").map(file => file.previousPath ?? file.path);
  if (expectedFiles?.some(file => !changed.includes(file))) {
    throw new Error(`A reviewed file is absent from the PR's pre-fix changes: ${fix.url}`);
  }
  const targets = expectedFiles ?? changed;
  const inventory = await db.select({ path: repoFiles.path }).from(repoFiles)
    .innerJoin(repos, and(eq(repos.id, repoFiles.repoId), eq(repos.analyzedRevision, fix.baseSha)))
    .where(and(eq(repoFiles.repoId, ranking.repoId), sql`${repoFiles.path} IN (SELECT jsonb_array_elements_text(${JSON.stringify(targets)}::jsonb))`));
  const available = new Set(inventory.map(row => row.path));
  const relevant = new Set(expectedFiles ?? available);
  return {
    k: limit, relevant: [...relevant].sort(),
    unavailable: expectedFiles ? expectedFiles.filter(file => !available.has(file)) :
      fix.files.filter(file => file.status === "added" || !available.has(file.previousPath ?? file.path)).map(file => file.path),
    metrics: relevant.size ? {
      ranked: measureRanking(ranking.files.map(file => file.path), relevant, limit),
      retrievalOnly: measureRanking(ranking.retrievalBaseline, relevant, limit),
    } : null,
  };
}
