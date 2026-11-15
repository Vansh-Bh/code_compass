import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";

export interface KeywordResult {
  id: number;
  symbolId: number | null;
  sourceType: "symbol" | "doc" | "source";
  revision: string;
  path: string;
  lineStart: number;
  lineEnd: number;
  content: string;
  score: number;
}

/** Deterministic PostgreSQL full-text baseline. Plain query terms are ANDed;
 * English stemming is intentional. Stable ties use path/line/type/chunk id. */
export async function searchKeywords(query: string, repoId: number, limit = 10): Promise<KeywordResult[]> {
  if (!Number.isSafeInteger(repoId) || repoId <= 0) throw new RangeError("repoId must be positive");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new RangeError("limit must be 1–50");
  if (query.length > 1000) throw new RangeError("query must be at most 1000 characters");
  if (!query.trim()) return [];
  const { rows } = await db.execute(sql`
    SELECT c.id, c.symbol_id AS "symbolId", c.source_type AS "sourceType",
      c.revision, f.path, c.line_start AS "lineStart", c.line_end AS "lineEnd", c.content,
      ts_rank_cd(to_tsvector('english', c.content), plainto_tsquery('english', ${query})) AS score
    FROM chunks c JOIN repo_files f ON f.id = c.file_id
    WHERE c.repo_id = ${repoId}
      AND to_tsvector('english', c.content) @@ plainto_tsquery('english', ${query})
    ORDER BY score DESC, f.path, c.line_start, c.source_type, c.id
    LIMIT ${limit}
  `);
  return rows.map((row) => ({
    id: Number(row.id), symbolId: row.symbolId === null ? null : Number(row.symbolId),
    sourceType: row.sourceType as KeywordResult["sourceType"], revision: String(row.revision),
    path: String(row.path), lineStart: Number(row.lineStart), lineEnd: Number(row.lineEnd),
    content: String(row.content), score: Number(row.score),
  }));
}
