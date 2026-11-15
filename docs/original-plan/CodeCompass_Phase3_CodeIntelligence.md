# Phase 3 — Code Intelligence: Design Doc

## Goal
Parse every source file (one language first — TypeScript/JS), extract functions/classes/methods/imports with exact line ranges.

## Builds On
`repo_files` rows classified as `source` (Phase 1).

## New Database Tables
```ts
symbols {
  id, repo_id -> repos.id, file_id -> repo_files.id,
  name, type: 'function'|'class'|'method'|'interface',
  line_start, line_end, language
}
```

## New Files
```
lib/parser/typescript.ts
lib/parser/queries/*.scm     # Tree-sitter query files
```
`lib/ingest/pipeline.ts` gains a new `parse` step (runs after `classify`).

## New API Routes
None — this runs as part of the existing job pipeline.

## Setup
1. `npm i node-tree-sitter tree-sitter-typescript`
2. Write Tree-sitter queries (`.scm` files) matching `function_declaration`, `class_declaration`, `method_definition`, `import_statement`, etc.
3. `lib/parser/typescript.ts` — loads each `source` file, builds the AST, runs the queries, inserts rows into `symbols`.
4. Add `parse` as a job type, chained after `classify` in `pipeline.ts`.

## Integration
Runs in the same background job chain as Phase 1, so the user sees one continuous progress indicator. `symbols` rows reference `repo_files.id`.

## Done When
After ingesting a known repo, querying `symbols` returns real function/class names with line ranges you can manually verify against the actual source file.

## What NOT to Build Yet
No relationships between symbols yet (that's Phase 4 — code graph), no other languages yet, no embeddings.
