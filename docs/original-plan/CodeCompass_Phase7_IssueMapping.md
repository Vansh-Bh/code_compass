# Phase 7 — Issue-to-Code Mapping: Design Doc

## Goal
Given one issue, produce a ranked list of the files most likely relevant to it.

## Builds On
`searchSimilar` (Phase 5), `symbol_edges`/`traverse` (Phase 4), Git history.

## New Database Tables
None required — the score breakdown can be returned in-memory by the function; caching is optional here (Phase 8 caches the explanation that depends on it).

## New Files
```
lib/mapping/rankFiles.ts
```

## New API Routes
None dedicated yet — this is called internally by Phase 8's explain route. Write a small test script or temporary debug route if you want to verify it standalone first.

## Setup
1. `lib/mapping/rankFiles.ts` combines three signals:
   - `semantic_similarity` — `searchSimilar(issue.title + issue.body, repoId)`
   - `graph_proximity` — inverse hop-count from any file already scoring highly (via `lib/graph/traverse.ts`)
   - `history_match` — count of related past commits/PRs touching the file (`git log --grep` or MCP PR/commit lookups)
2. `score(file) = w1·semantic_similarity + w2·graph_proximity + w3·history_match` — store the three components separately, not just the combined score.

## Integration
Runs **on demand** at issue-click time, not as part of the bulk ingestion pipeline (precomputing for every issue on every repo would be wasted work). Feeds directly into Phase 8.

## Done When
For a few known issues, `rankFiles` returns files a human would agree are actually relevant, with a visible score breakdown per file.

## What NOT to Build Yet
No explanation text generation yet (Phase 8) — this phase only produces a ranked list, not prose.
