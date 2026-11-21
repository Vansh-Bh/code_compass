import { sql } from "drizzle-orm";
import { corpusExpression, diversifyResults, searchPolicy, type Corpus, type SearchOptions } from "@/lib/retrieval/policy";
import { db } from "@/lib/db/client";
import { embeddingConfig, embeddingProfile, embedTexts, type EmbeddingConfig } from "./provider";
import type { KeywordResult } from "@/lib/retrieval/search";

/** Exact cosine search for the selected corpus in the current snapshot/profile. */
export async function searchSimilar(query: string, repoId: number, limit = 10, config: EmbeddingConfig = embeddingConfig(),
  options: SearchOptions & { signal?: AbortSignal } = {}): Promise<KeywordResult[]> {
  if (!Number.isSafeInteger(repoId) || repoId <= 0) throw new RangeError("repoId must be positive");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new RangeError("limit must be 1–50");
  if (query.length > 1000) throw new RangeError("query must be at most 1000 characters");
  if (!query.trim()) return [];
  const policy = searchPolicy(options, limit);
  const profile = embeddingProfile(config);
  // Check before spending a query embedding request.
  const coverage = await db.execute(sql`SELECT count(*)::int AS total, count(e.chunk_id)::int AS embedded
    FROM chunks c JOIN repo_files f ON f.id=c.file_id LEFT JOIN chunk_embeddings e ON e.chunk_id=c.id AND e.profile=${profile}
    WHERE c.repo_id=${repoId} AND ${policy.filter}`);
  const { total, embedded } = coverage.rows[0];
  if (!Number(total)) return [];
  if (total !== embedded) throw new Error(`Embeddings incomplete (${embedded}/${total}); run npm run embed -- ${repoId}`);
  const { vectors } = await embedTexts([query], config, "query", options.signal);
  return db.transaction(async (tx) => {
    // Repeatable snapshot protects coverage/results if re-ingestion commits now.
    const current = await tx.execute(sql`SELECT count(*)::int AS total, count(e.chunk_id)::int AS embedded
      FROM chunks c JOIN repo_files f ON f.id=c.file_id LEFT JOIN chunk_embeddings e ON e.chunk_id=c.id AND e.profile=${profile}
      WHERE c.repo_id=${repoId} AND ${policy.filter}`);
    if (current.rows[0].total !== current.rows[0].embedded) throw new Error("Snapshot changed; re-embed the repository");
    const { rows } = await tx.execute(sql`
      WITH candidates AS MATERIALIZED (
        SELECT c.*, e.embedding, f.path, ${corpusExpression} AS corpus FROM chunks c
        JOIN chunk_embeddings e ON e.chunk_id=c.id
        JOIN repo_files f ON f.id=c.file_id
        WHERE c.repo_id=${repoId} AND e.profile=${profile} AND ${policy.filter}
      )
      SELECT id, symbol_id AS "symbolId", source_type AS "sourceType", revision, path, corpus,
        line_start AS "lineStart", line_end AS "lineEnd", content,
        1 - (embedding <=> ${JSON.stringify(vectors[0])}::vector) AS score
      FROM candidates
      ORDER BY score DESC, path, CASE WHEN ${policy.deduplicate} AND source_type = 'symbol' THEN 0 ELSE 1 END, line_start, source_type, id LIMIT ${policy.candidateLimit}
    `);
    const ranked = rows.map((row) => ({ id: Number(row.id), symbolId: row.symbolId === null ? null : Number(row.symbolId),
      sourceType: row.sourceType as KeywordResult["sourceType"], corpus: row.corpus as Corpus, revision: String(row.revision), path: String(row.path),
      lineStart: Number(row.lineStart), lineEnd: Number(row.lineEnd), content: String(row.content), score: Number(row.score) }));
    return diversifyResults(ranked, limit, policy.deduplicate);
  }, { isolationLevel: "repeatable read" });
}
