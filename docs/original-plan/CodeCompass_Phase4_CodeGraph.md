# Phase 4 — Code Graph: Design Doc

## Goal
Derive relationships between symbols — imports, calls, extends, implements, tested-by.

## Builds On
`symbols` table (Phase 3).

## New Database Tables
```ts
symbol_edges {
  id, from_symbol_id -> symbols.id, to_symbol_id -> symbols.id,
  edge_type: 'imports'|'calls'|'extends'|'implements'|'tested_by'
}
```

## New Files
```
lib/graph/resolve.ts     # import/call strings -> real symbol_ids
lib/graph/traverse.ts     # recursive CTE wrappers
```
`lib/ingest/pipeline.ts` gains a `graph` step (runs after `parse`).

## New API Routes
None yet — this table has no consumers until Phase 7 and Phase 9.

## Setup
1. Extend the Phase 3 parser with more queries: call-expressions, import specifiers, class heritage clauses.
2. `lib/graph/resolve.ts` — matches raw import paths/call names against your own `symbols` table to produce real edges (this is the fiddly part — string/path resolution, not parsing).
3. `lib/graph/traverse.ts` — wraps `WITH RECURSIVE` queries for "get all callers/callees N hops from symbol X."
4. Add `graph` as a job type, chained after `parse`.

## Integration
No UI consumes this yet. It exists so Phase 7 (ranking) and Phase 9 (visualization) have real data to read later — verify it with manual queries/a debug script for now, not a UI.

## Done When
Running a recursive CTE against `symbol_edges` for a known symbol returns its actual callers/callees, verified by hand against the source.

## What NOT to Build Yet
No graph visualization (Phase 9), no use in file ranking (Phase 7) — those come later and just read this table.
