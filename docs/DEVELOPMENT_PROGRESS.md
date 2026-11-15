# CodeCompass development progress

Updated 2026-11-15. This file owns implementation history and verification. The [audit](CODEBASE_AUDIT.md) owns architecture/gaps; the [roadmap](UPDATED_ROADMAP.md) owns future priorities. Original Phase 0–12 plans remain unchanged in `original-plan/`.

## Current state

Discovery, MCP transport, queued ingestion, TS/JS analysis, code relationships, retained content, keyword search and local semantic search are implemented to the limits documented in the audit. Phases 6–8 and 10–12 are unimplemented; Phase 9 has an overview and symbol table only. Retrieval mechanics work, but a real repository comparison showed noisy archived research matches. **The bounded retrieval corpus/diversity correction is now delivered; next is Phase 6 issue intelligence.** The user's no-paid-API preference persists.

## Original audit and completed milestones

Before implementation, all 13 phase documents and the application, routes, services, schemas, parser, graph, MCP integration and scripts were inspected. Read-only database inspection found six baseline tables, persisted symbol/edge data and two running job rows; those were point-in-time observations, not current worker status. Existing uncommitted schema/parser/pipeline/detail-page changes and diagnostic scripts were preserved as baseline work. The three requested audit/roadmap/progress documents were created before implementation.

| Milestone | Completed work | Important boundaries |
| --- | --- | --- |
| Phase 4A graph correctness | Import aliases/defaults/namespaces, export validation, exact ownership and declaration blocks, function expressions/default declarations, generic inheritance, bounded cycle-safe traversal, failure propagation and regression coverage | Heuristic static resolution; test imports are not execution coverage; full compiler/type/module resolution remains deferred |
| Phase 1B reliable ingestion | Enqueue validation/deduplication, separate worker, repository session locking, unfinished-job restart, terminal-job guards, atomic file/symbol/edge replacement including empty snapshots, accurate queued/running polling and MCP shutdown | No hung-session lease recovery or archive budget; parsing currently occurs inside a long transaction; legacy duplicate jobs can run sequentially |
| Phase 5A retrieval | Commit-pinned archive ingestion, retained UTF-8 text/hashes, source/doc/symbol windows, repo-scoped deterministic keyword search and CLI | Retention caps, omitted overlong lines and overlapping windows; no full-text index tuning or source history archive |
| Phase 5B local embeddings | Local-only Ollama/Nomic adapter, pgvector storage, model profiles, resumable batches, exact cosine search, baseline comparison and optional post-ingest worker indexing | No paid API, search UI or dedicated embedding-job scheduler; model tags must not be replaced in place |
| Migration command | `npm run db:migrate`, sorted additive SQL, checksums/history, session locking, transactional DDL/history and repeat-run handling | Existing base schema required; initial setup still enables vector and uses Drizzle push |

No automatic commits or pushes were performed. Implementation and fixture verification did not migrate or rewrite application data. The user subsequently applied migrations, ingested a repository and ran keyword/vector indexing/search locally.

## Runtime corrections and real-use evidence

### Model context limits

A real batch failed after 64 saved chunks because Ollama returned “the input length exceeds the context length.” Byte/line limits and requesting context 8192 do not guarantee token fit. The adapter now isolates rejected inputs, splits at Unicode code-point boundaries and pools length-weighted normalized vectors. It preserves original evidence and existing normal embeddings/profile; unrelated HTTP 400 errors still fail. Guards stop irreducible subdivision. Pooling is approximate and needs relevance evaluation.

The exact previously failing 16-chunk batch was verified locally: 16 vectors with 768 dimensions and 10,848 reported tokens, without database writes during that verification.

### Long-running database connections

A real indexing run saved 6,320 additional chunks before its dedicated lock connection terminated with an unhandled error. The host's exact disconnect reason was not established. The indexer now uses the lock-owning session for reads/writes, sends 15-second heartbeats, handles client errors and destroys a broken connection. It stops safely rather than writing through a replacement session after losing the lock. Pool-level idle errors are handled and TCP keepalive is enabled. A forced-disconnect test preserved the first 16 vectors and resumed only the remaining two.

### Retrieval observations

A real local-model smoke test indexed three synthetic chunks (64 reported tokens). Sign-in wording ranked session validation first (cosine about 0.660); moving-particle wording ranked animation first (about 0.645). Keyword search had no matches for those phrasings. This validated the integration only.

The user then completed indexing for a real repository and ran comparison search. Results included research/archive HTML and unrelated symbols for a sign-in question. Successful execution, overlap@10 and cosine scores do not establish retrieval relevance. Known-question evaluation and corpus classification are the next task.

## Repository cleanup

- Removed the Next.js starter homepage and five starter SVGs; `/` now redirects to `/discover`, and layout metadata identifies CodeCompass.
- Removed the synthetic import probe whose cases are covered by automated graph tests. Kept the grammar diagnostic and real-data module/graph inspection scripts.
- Module probing now requires an explicit repository; diagnostics close their database pools and report the actual Node-loader invocation. Re-ingestion comments describe queueing accurately.
- Added a placeholder-only `.env.local.example` exception to `.gitignore`; real `.env` files remain ignored. README now distinguishes first-time pgvector/base-schema setup from upgrades.
- Consolidated repeated milestone prose into this file, preserved the original audit comparison, and made the roadmap describe current priorities.
- Kept useful shadcn configuration/helpers, shared agent instructions, migrations, test fixtures, diagnostics and the lockfile. Local binaries/logs/models remain ignored.

## Verification ledger

Most recent full backend verification before this cleanup:

| Check | Result |
| --- | --- |
| `npm test` | 25 cases passed |
| Isolated PostgreSQL/pgvector integration | 10 cases passed |
| TypeScript (`--noEmit --incremental false`) | Passed |
| Grammar compilation | TypeScript, TSX and JavaScript queries compiled |
| Lint | Passed with five baseline warnings |
| Webpack production build | Passed during feature implementation |
| Default Turbopack build | Blocked in the execution environment by worker port-binding permission; default unchanged |
| Migration runner | Initial recording, reruns, checksum rejection and DDL/history rollback passed |
| Live local Ollama | Synonym fixtures and previously failing context batch verified |

The integration suite exercises production ingestion with fixture archive/revision responses, atomic failure rollback, enqueue concurrency, session lock exclusion, unfinished-job recovery, empty replacements, search evidence/identity, vector batch recovery, model/dimension isolation, migration history and forced embedding-session termination. It does not prove real-model ranking quality or hung-worker timeout recovery.

Cleanup-specific results are recorded below after execution. Temporary databases/services used for earlier checks were removed; downloaded Docker images may remain cached. Secrets were never included in documentation or command output.

### Reproducing tests

Use Node 24+. `npm test` needs no credentials or database. Provision a separate disposable pgvector-capable database whose name ends in `_test`:

```sh
export TEST_DATABASE_URL='postgresql://user:password@localhost:5432/codecompass_test'
psql "$TEST_DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS vector;'
DATABASE_URL="$TEST_DATABASE_URL" npx drizzle-kit push --force
npm run test:integration
```

The runner rejects a missing test URL, names without `_test`, and a test database address matching the configured application database. Tests create fixture repos and temporary fault-injection functions/triggers; never point them at application data. Setup commands and model usage live in [README](../README.md) and [LOCAL_SEMANTIC_SEARCH.md](LOCAL_SEMANTIC_SEARCH.md).

## Remaining work

Fix demonstrated retrieval noise, then implement independently refreshed issue persistence and transparent scoring. Later ranking must combine separate retrieval/graph/history signals and use production-code evaluation. Explanations need validated citations and a local generation-model decision. Deployment still needs bounded archives, hung-worker policy, parser asset tracing, structured parse diagnostics, large-repo transaction tuning and CI. Do not introduce paid API dependencies without changing the user's stated preference.

### Cleanup verification

Re-ran all 25 unit cases, TypeScript, lint and the Webpack production build successfully. Lint retains the same five baseline warnings. Production smoke check: `/` returns HTTP 307 to `/discover`; discovery returns HTTP 200 with the CodeCompass title. The temporary server was stopped. Missing-argument module/graph diagnostics exit with status 1 and correct usage text. Documentation links, removed-asset references, the environment template's secret patterns, `.gitignore` behavior and `git diff --check` were verified. All 13 original phase documents remain present and unchanged. Database integration tests were not repeated for this documentation/assets/diagnostic cleanup; the last full database suite remains 10 passing cases. Nothing was staged, committed or pushed.


## Retrieval corpus and evidence-diversity milestone

Added `lib/retrieval/policy.ts` shared by keyword and semantic queries, with explicit application/documentation/reference/generated labels. Project scope filters recognizable archives/research, licenses/prompts/fixtures and generated files/headers before ranking; all/raw options preserve access to the retained corpus. Query-time filtering avoids a migration or regeneration of existing embeddings. Coverage checks use the selected corpus, so missing excluded vectors do not block project search.

Added bounded candidate overfetch (20 × limit, capped at 500), suppression of overlapping or identical same-file passages and a two-passage/file cap. Higher-ranked evidence wins; symbol evidence breaks equal-score ties. Scores and citations are unchanged. CLI parsing is shared by keyword and comparison commands. `--all` includes all categories with diversification; `--raw` reproduces original corpus/ranking. No blended/hybrid scoring or claim-confidence threshold was added.

Read-only verification on repository 19 used three questions and inspected actual matched code. Archived sign-in HTML disappeared, but game-answer validators still falsely matched sign-in wording; no login implementation was inferred. Attachment storage stayed first with its overlapping duplicate removed. Translation implementation stayed near the top with a duplicate source window removed. Detailed observations and reproduction commands are in [RETRIEVAL_EVALUATION.md](RETRIEVAL_EVALUATION.md). No application records or model configuration changed.

Files changed: both search services, new policy/CLI helpers, search/comparison scripts, retrieval unit and database integration tests, README, local semantic guide, evaluation notes and the three development documents. No schema/dependency changes, commits or pushes. Existing ingestion/embedding behavior and original plans are preserved.

Verification: 28 unit cases and all 11 isolated PostgreSQL/pgvector integration cases passed. The new integration fixture checks JS/SQL category parity, missing excluded-vector behavior, all/raw access, symbol/source overlap suppression and per-file caps. The original exact-evidence test now verifies both diversified evidence and raw symbol access. TypeScript, lint (five existing warnings), documentation links, diff checks and the Webpack production build passed. The temporary database was removed after verification.
