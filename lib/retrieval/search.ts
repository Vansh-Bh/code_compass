import { sql } from "drizzle-orm";
import { corpusExpression, diversifyResults, searchPolicy, type Corpus, type SearchOptions } from "./policy";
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
  corpus: Corpus;
}

/** Deterministic PostgreSQL full-text baseline. Plain query terms are ANDed;
 * English stemming is intentional. Project filtering/diversification is the
 * default; scope=all and deduplicate=false preserves the raw baseline. */
export async function searchKeywords(query: string, repoId: number, limit = 10, options: SearchOptions & { webQuery?: boolean } = {}): Promise<KeywordResult[]> {
  if (!Number.isSafeInteger(repoId) || repoId <= 0) throw new RangeError("repoId must be positive");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new RangeError("limit must be 1–50");
  if (query.length > 1000) throw new RangeError("query must be at most 1000 characters");
  if (!query.trim()) return [];
  const policy = searchPolicy(options, limit);
  const tsquery = options.webQuery ? sql`websearch_to_tsquery('english', ${query})` : sql`plainto_tsquery('english', ${query})`;
  const { rows } = await db.execute(sql`
    SELECT c.id, c.symbol_id AS "symbolId", c.source_type AS "sourceType",
      c.revision, f.path, ${corpusExpression} AS corpus, c.line_start AS "lineStart", c.line_end AS "lineEnd", c.content,
      ts_rank_cd(to_tsvector('english', c.content), ${tsquery}) AS score
    FROM chunks c JOIN repo_files f ON f.id = c.file_id
    WHERE c.repo_id = ${repoId} AND ${policy.filter}
      AND to_tsvector('english', c.content) @@ ${tsquery}
    ORDER BY score DESC, f.path, CASE WHEN ${policy.deduplicate} AND c.source_type = 'symbol' THEN 0 ELSE 1 END, c.line_start, c.source_type, c.id
    LIMIT ${policy.candidateLimit}
  `);
  const ranked = rows.map((row) => ({
    id: Number(row.id), symbolId: row.symbolId === null ? null : Number(row.symbolId),
    sourceType: row.sourceType as KeywordResult["sourceType"], revision: String(row.revision),
    corpus: row.corpus as Corpus, path: String(row.path), lineStart: Number(row.lineStart), lineEnd: Number(row.lineEnd),
    content: String(row.content), score: Number(row.score),
  }));
  return diversifyResults(ranked, limit, policy.deduplicate);
}
