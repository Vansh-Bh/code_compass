import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { fileContents, repoFiles, repos, symbols } from "@/lib/db/schema";
import { excerpt } from "@/lib/explain/excerpt";
import { getNeighbors } from "./traverse";

export const neighborhoodLimit = 48;

export async function loadSymbol(repoId: number, symbolId: number) {
  return db.transaction(async tx => {
    const [symbol] = await tx.select({
      id: symbols.id, name: symbols.name, type: symbols.type, language: symbols.language,
      lineStart: symbols.lineStart, lineEnd: symbols.lineEnd, path: repoFiles.path,
      revision: repos.analyzedRevision, content: fileContents.content,
    }).from(symbols)
      .innerJoin(repoFiles, and(eq(repoFiles.id, symbols.fileId), eq(repoFiles.repoId, symbols.repoId)))
      .innerJoin(repos, eq(repos.id, symbols.repoId))
      .leftJoin(fileContents, and(eq(fileContents.fileId, symbols.fileId), eq(fileContents.revision, repos.analyzedRevision)))
      .where(and(eq(symbols.repoId, repoId), eq(symbols.id, symbolId)));
    if (!symbol?.revision) return;
    const neighbors = await getNeighbors(symbolId, { repoId, limit: neighborhoodLimit + 1, database: tx });
    const { content, ...location } = symbol;
    const code = content ? excerpt(content.split("\n").slice(symbol.lineStart - 1, symbol.lineEnd).join("\n"), symbol.lineStart, 36, 4000) : undefined;
    return { symbol: { ...location, revision: symbol.revision }, code, neighbors: neighbors.slice(0, neighborhoodLimit),
      truncated: neighbors.length > neighborhoodLimit };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
