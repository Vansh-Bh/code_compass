import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repoFiles, repos } from "@/lib/db/schema";
import type { PREvidence } from "@/lib/issues/pr-evidence";
import type { rankFiles } from "./rank-files";

export async function evaluateMapping(ranking: Awaited<ReturnType<typeof rankFiles>>, fix: PREvidence, limit: number) {
  if (!fix.merged || ranking.revision !== fix.baseSha) throw new Error("Mapping evaluation requires the reviewed PR base revision");
  const targets = fix.files.filter(file => file.status !== "added").map(file => file.previousPath ?? file.path);
  const inventory = await db.select({ path: repoFiles.path }).from(repoFiles)
    .innerJoin(repos, and(eq(repos.id, repoFiles.repoId), eq(repos.analyzedRevision, fix.baseSha)))
    .where(and(eq(repoFiles.repoId, ranking.repoId), sql`${repoFiles.path} IN (SELECT jsonb_array_elements_text(${JSON.stringify(targets)}::jsonb))`));
  const relevant = new Set(inventory.map(row => row.path));
  const measure = (paths: string[]) => {
    const top = paths.slice(0, limit);
    const first = top.findIndex(path => relevant.has(path));
    const hits = top.filter(path => relevant.has(path)).length;
    return { recall: hits / relevant.size, reciprocalRank: first < 0 ? 0 : 1 / (first + 1), precision: hits / limit };
  };
  return {
    k: limit, relevant: [...relevant].sort(),
    unavailable: fix.files.filter(file => file.status === "added" || !relevant.has(file.previousPath ?? file.path)).map(file => file.path),
    metrics: relevant.size ? {
      ranked: measure(ranking.files.map(file => file.path)), retrievalOnly: measure(ranking.retrievalBaseline),
    } : null,
  };
}
