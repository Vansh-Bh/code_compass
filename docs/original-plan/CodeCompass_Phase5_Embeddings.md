# Phase 5 — Embeddings & Semantic Search: Design Doc

## Goal
Embed meaningful chunks (functions, classes, doc sections) and enable similarity search.

## Builds On
`symbols` (Phase 3), README/doc content already fetched in Phase 1.

## New Database Tables
```ts
chunks {
  id, repo_id -> repos.id, symbol_id -> symbols.id (nullable, null = doc chunk),
  source_type: 'symbol'|'doc', content, embedding: vector(1536)
}
```

## New Files
```
lib/embeddings/index.ts    # embed + store
lib/embeddings/search.ts   # searchSimilar()
```
`lib/ingest/pipeline.ts` gains an `embed` step (runs after `graph`).

## New API Routes
None yet — `searchSimilar()` is a utility function, not consumed by a route until Phase 7/9.

## Setup
1. Get an embeddings API key.
2. `CREATE EXTENSION IF NOT EXISTS vector;` (one-time, if not already done).
3. Migration adding `chunks` with `embedding vector(N)` matching your provider's dimension.
4. `lib/embeddings/index.ts` — batches symbols + doc sections, calls the API, stores vectors.
5. Once you have real data volume: `CREATE INDEX ON chunks USING hnsw (embedding vector_cosine_ops);`
6. `lib/embeddings/search.ts` exports `searchSimilar(query, repoId)` using `ORDER BY embedding <=> $1 LIMIT K`.

## Integration
Build a naive keyword-match version of the same function first, so you can compare it against the embeddings version and confirm embeddings are actually earning their cost before relying on them.

## Done When
`searchSimilar('some query', repoId)` returns plausible, relevant chunks for a known repo — and you've compared results against the naive baseline.

## What NOT to Build Yet
No issue scoring (Phase 6), no file ranking (Phase 7) — this phase just makes the search function work in isolation.
