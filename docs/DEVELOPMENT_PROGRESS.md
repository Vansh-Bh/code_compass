# CodeCompass development progress

Updated 2026-11-20. This file owns implementation history and verification. The [audit](CODEBASE_AUDIT.md) owns architecture/gaps; the [roadmap](UPDATED_ROADMAP.md) owns future priorities. Original Phase 0–12 plans remain unchanged in `original-plan/`.

## Current state

Discovery, MCP transport, queued ingestion, TS/JS analysis, code relationships, retained content, keyword search and local semantic search are implemented to the limits documented in the audit. Phase 6 adds issue refresh, heuristic signals and reviewed PR evidence. Phase 7 has a CLI ranking baseline, and Phase 12 has an initial file-ranking benchmark. Phases 8 and 10–11 are unimplemented, and Phase 9 has an overview and symbol table. Retrieval includes bounded corpus and diversity filters. The user's no-paid-API preference persists.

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

Current verification, with earlier specialized checks retained:

| Check | Result |
| --- | --- |
| `npm test` | 50 cases passed |
| Isolated PostgreSQL/pgvector integration | 22 cases passed |
| TypeScript (`--noEmit --incremental false`) | Passed |
| Grammar compilation | TypeScript, TSX and JavaScript queries compiled |
| Lint | Passed with five baseline warnings |
| Webpack production build | Passed during feature implementation |
| Default Turbopack build | Passed outside the sandbox's worker-port restriction |
| Migration runner | Initial recording, reruns, checksum rejection and DDL/history rollback passed |
| Live local Ollama | Synonym fixtures and previously failing context batch verified |

The integration suite exercises production ingestion with fixture archive/revision responses, atomic failure rollback, enqueue concurrency, session lock exclusion, unfinished-job recovery, empty replacements, search evidence/identity, vector batch recovery, model/dimension isolation, migration history and forced embedding-session termination. It does not prove real-model ranking quality or hung-worker timeout recovery.

Milestone-specific results are recorded below. Temporary databases/services used for checks were removed; downloaded Docker images may remain cached. Secrets were never included in documentation or command output.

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

Phase 6B has saved PR evidence, editable manual associations, previously open issue browsing and a nine-case scoring pilot. Broader calibration remains open. Phase 7 needs independent ranking evaluation before Phase 8 uses its results. Explanations need validated citations and a local generation-model decision. Deployment still needs bounded archives, hung-worker policy, parser asset tracing, structured parse diagnostics, large-repo transaction tuning and CI. Do not introduce paid API dependencies without changing the user's stated preference.

### Cleanup verification

Re-ran all 25 unit cases, TypeScript, lint and the Webpack production build successfully. Lint retains the same five baseline warnings. Production smoke check: `/` returns HTTP 307 to `/discover`; discovery returns HTTP 200 with the CodeCompass title. The temporary server was stopped. Missing-argument module/graph diagnostics exit with status 1 and correct usage text. Documentation links, removed-asset references, the environment template's secret patterns, `.gitignore` behavior and `git diff --check` were verified. All 13 original phase documents remain present and unchanged. Database integration tests were not repeated for this documentation/assets/diagnostic cleanup; the last full database suite remains 10 passing cases. Nothing was staged, committed or pushed.


## Retrieval corpus and evidence-diversity milestone

Added `lib/retrieval/policy.ts` shared by keyword and semantic queries, with explicit application/documentation/reference/generated labels. Project scope filters recognizable archives/research, licenses/prompts/fixtures and generated files/headers before ranking; all/raw options preserve access to the retained corpus. Query-time filtering avoids a migration or regeneration of existing embeddings. Coverage checks use the selected corpus, so missing excluded vectors do not block project search.

Added bounded candidate overfetch (20 × limit, capped at 500), suppression of overlapping or identical same-file passages and a two-passage/file cap. Higher-ranked evidence wins; symbol evidence breaks equal-score ties. Scores and citations are unchanged. CLI parsing is shared by keyword and comparison commands. `--all` includes all categories with diversification; `--raw` reproduces original corpus/ranking. No blended/hybrid scoring or claim-confidence threshold was added.

Read-only verification on repository 19 used three questions and inspected actual matched code. Archived sign-in HTML disappeared, but game-answer validators still falsely matched sign-in wording; no login implementation was inferred. Attachment storage stayed first with its overlapping duplicate removed. Translation implementation stayed near the top with a duplicate source window removed. Detailed observations and reproduction commands are in [RETRIEVAL_EVALUATION.md](RETRIEVAL_EVALUATION.md). No application records or model configuration changed.

Files changed: both search services, new policy/CLI helpers, search/comparison scripts, retrieval unit and database integration tests, README, local semantic guide, evaluation notes and the three development documents. No schema/dependency changes, commits or pushes. Existing ingestion/embedding behavior and original plans are preserved.

Verification: 28 unit cases and all 11 isolated PostgreSQL/pgvector integration cases passed. The new integration fixture checks JS/SQL category parity, missing excluded-vector behavior, all/raw access, symbol/source overlap suppression and per-file caps. The original exact-evidence test now verifies both diversified evidence and raw symbol access. TypeScript, lint (five existing warnings), documentation links, diff checks and the Webpack production build passed. The temporary database was removed after verification.


## Phase 6A — independent issue snapshots and signals

Implemented validated GitHub MCP pagination, string/object/node label normalization, issue persistence/upsert and independent refresh. Migration 0003 adds `issues` and a successful-refresh timestamp. Refresh serializes per repository, fetches all bounded pages before replacement, checks total/cursor consistency, preserves previous rows/time on failure, and marks absent records `not_open`. Reopened issue numbers retain row identity. It does not change analysis jobs, source snapshots or embeddings.

Repository pages now show an issue section even when source analysis is not ready: never-fetched/empty/refresh/error states, top 100 of the cached open count, labels, body previews, GitHub links and expandable heuristic reasons. Phase 6A uses deterministic `heuristic-v1` scores and low confidence throughout; no LLM, paid API or fabricated past-PR evidence. The original phase remains partial until PR-backed scoring/calibration is addressed. [ISSUE_INTELLIGENCE.md](ISSUE_INTELLIGENCE.md) defines formulas and API limits.

Live verification found the installed MCP server sometimes returns string labels; the adapter now handles this format as well as object/node lists. A complete real MCP refresh for public `expressjs/serve-static` stored ten open issues only in a disposable database. The MCP binary printed an upstream stdin-close warning during shutdown; the completed refresh and parent process succeeded. No application schema/data was migrated automatically.

Refresh is synchronous (up to ten pages/1,000 issues, 90-second processing budget plus connection/request completion, 20-second per issue-tool timeout and 120-second route duration). It holds a transaction while fetching. Durable issue jobs, large-repo pagination UI, PR-backed file signals and calibrated/local-model clarity assessment remain later work.

Files: schema and MCP client, new issue adapter/refresh service and deterministic scorer, migration 0003, refresh API, repository issue components, unit/integration coverage, package scripts, README and these development documents. No dependency changes, commits or pushes. Exact next stage: Phase 6B related-PR changed-file evidence and scoring calibration.

Phase 6A verification: 31 unit cases and 14 isolated PostgreSQL/pgvector integration cases passed. Tests cover cursor following, stable row identity/reopening, missing/empty lists, provider/partial/cursor/page-cap failures, concurrent refresh exclusion, invalid/missing repo requests and the successful HTTP path. TypeScript, lint (five baseline warnings), documentation links, diff checks and the Webpack production build passed. A production server against the disposable database rendered real fetched issue cards and rejected an invalid refresh with HTTP 400. Temporary server/database removed after verification. User application migrations remain pending; run `npm run db:migrate` before starting the new version.

### Pre-ingestion issue visibility correction

The initial Phase 6A page gated its issue section on a `repos` row, which was previously created only by ingestion. The issue section now renders for never-ingested repositories too. Its refresh button submits owner/name; the API validates and normalizes them and creates a repository identity within the successful refresh transaction. Failed refreshes roll back new identities. Existing ID-based refresh remains supported. Identity creation shares ingestion's advisory lock and case-insensitive lookup, avoiding duplicate rows or unintended ingestion jobs. The page keeps **Ingest this repo** visible for an issue-only identity; ingestion later reuses that identity and retains its issues. Page GETs remain read-only. No additional schema migration or dependency was needed.

Verification: 31 unit and 16 isolated database integration cases passed, including first refresh without source/job rows, subsequent ingestion preserving identity/issues, first-refresh rollback, shared-lock exclusion and malformed/ambiguous API identities. TypeScript, lint (five existing warnings) and the Webpack production build passed. HTTP smoke checks against a disposable database verified the unregistered page, read-only GET, cached issue cards with the ingestion action still visible, mixed-case repository lookup and invalid-identity rejection. The smoke fixture simulated a saved snapshot; the database tests exercised the actual POST/service with mocked MCP responses. No application data changed, and nothing was staged, committed or pushed. Next stage remains Phase 6B.

### Refresh button identity correction (2026-11-16)

The user reported `Valid owner and name are required` across repository pages. This is an identifier-validation error, before GitHub is called. The previous button depended entirely on owner/name props after its earlier ID-only contract changed; it had no fallback if those props were absent. The exact failing browser payload was not captured. The button now receives the stored repository ID as well as owner/name, uses the ID for known repositories and reads the current dynamic route for never-ingested repositories or missing older props. A shared client request builder normalizes names, rejects missing identities before fetching and uses the current route if it disagrees with old page props. Non-JSON HTTP errors now display a retry message instead of a JSON parsing exception. The API still accepts one identity form per request.

Verification: 33 unit tests and 16 isolated database integration tests passed. New checks cover ID-only/absent props, route normalization, navigation with old props and missing/invalid identities; the production POST path accepts both builder outputs. TypeScript, lint (five baseline warnings), diff checks and the Webpack production build passed. Actual Firefox clicks against the production build, a disposable database and a local MCP fixture returned HTTP 200 for both a known repository (ID payload) and a never-ingested repository (owner/name payload), rendered the fetched issue and retained the ingestion action. These browser checks used fixture issues, not live GitHub data. Read-only inspection confirmed application issue schema was already present; no application records or credentials were modified. No additional migration, dependencies, commits or pushes. Next remains Phase 6B.


## Phase 6B first milestone — PR evidence collection (2026-11-16)

Implemented `npm run issues:pr -- owner/repository PR_NUMBER`, backed by MCP `pull_request_read`. It emits a complete JSON report containing PR identity, merged state, base/head commit IDs, changed paths, renamed paths, line counts and explicit issue mentions. Pagination is capped at 1,000 files; malformed/duplicate/incomplete results and metadata changes abort the report. The installed MCP server omits zero-valued additions/deletions; these normalize to zero. Issue mentions are text references, including possible quoted/example references, and do not establish closure or similarity. File lists describe the PR diff at the reported commits, not current repository contents.

Use `npm run --silent issues:pr -- expressjs/serve-static 247 > /tmp/pr-evidence.json` for a clean JSON artifact. Requires the existing GitHub MCP configuration, no database, ingestion, embeddings or paid model. Reports are generated on demand and are not persisted in the application database or shown in the UI. Difficulty scores remain heuristic-v1.

Verification: 35 unit tests, TypeScript and lint passed (five existing warnings). Tests cover pagination, renames, omitted zero statistics, references, partial/duplicate files and PR changes during collection. Live read-only verification of expressjs/serve-static PR 247 returned one changed file and merged status; the CLI output parsed as JSON. The upstream MCP process printed its existing stdin-close warning on shutdown, while the command exited successfully. No application data changed. Database/build checks were not repeated because this milestone changes only the CLI and backend adapter, without schema or UI changes.

Next: persist reviewed PR evidence, associate verified issue/fix pairs and evaluate scoring on a small manually checked set. Phase 6B remains partial; automatic similarity and calibrated difficulty are not implemented.


## Phase 6B — saved PR evidence and manual associations

Added migration 0004, typed PR/report review tables, a transactional save service, CLI save/review flags and issue-card evidence rendering. Collection completes before database writes. Failed collection or invalid review targets preserve prior data; successful refreshes retain row identity. Reviews retain the approved report, fingerprint, note and time, so changed evidence can be flagged for review while showing the old snapshot. A manual association is independent of merge status and is not a verified GitHub closing event. Only cached issues in the same repository can be linked. Scores remain unchanged.

Verified 35 unit and 17 isolated PostgreSQL integration tests, including migration ledger/reruns, stable identity, explicit confirmation, unchanged refresh fingerprints, stale reviewed snapshots, missing-issue/provider failures, re-review and cascade cleanup. TypeScript, lint (five baseline warnings), diff checks and Webpack production build passed. The actual CLI saved and confirmed a fixture PR via a local MCP server; production HTTP checks showed evidence, open/unmerged state, changed paths and stale warning. All writes used a disposable database; no application migration or data writes were performed. No dependencies, commits or pushes.

Use `npm run db:migrate`, restart the app and follow the issue-intelligence save/review guide. Next is a reviewed set of merged issue/fix examples and scoring evaluation. Calibration, independent saved-PR browsing, review retraction/editor, closed-issue UI and automatic similarity remain incomplete.

## Phase 6B scoring pilot (2026-11-20)

Reviewed nine merged issue/fix pairs across three public repositories and added `npm run --silent issues:evaluate` to rerun the production scorer against the reviewed inputs. The CLI checks the issue snapshot fingerprint and merged PR commits, then reports the complete changed-file evidence and pairwise results. In this sample, clarity ordered 17 of 20 comparable pairs correctly with three ties. Difficulty agreed on 10 of 26 pairs, reversed 10 and tied six. The [evaluation notes](ISSUE_INTELLIGENCE.md#scoring-evaluation-on-merged-fixes) record the rubric and case-by-case results.

Verified all nine cases through the read-only GitHub MCP server. A local MCP fixture confirmed that changed issue text, changed PR commits and a mismatched issue identity produce errors without emitting JSON. The 35 unit tests, TypeScript and lint passed, with five existing lint warnings. The command requires no database and product scores stay on heuristic-v1.

## Phase 6B review controls and issue views (2026-11-20)

Repository pages now offer paginated **Open** and **Previously open** views. Review notes can be edited independently of the confirmed PR snapshot and confirmation time. Retraction removes only the selected association after confirmation. An atomic, repository-scoped comparison prevents old forms from overwriting newer reviews. The existing migration 0004 covers these changes.

The 35 unit tests, 18 disposable PostgreSQL integration tests, TypeScript and the Webpack production build passed. Lint retained five existing warnings. Firefox checks against the production build covered a never-fetched page, switching views, paging to a retained issue, rejecting a blank note, saving over a stale PR snapshot, canceling and confirming retraction, and out-of-range page clamping. A database check confirmed the PR snapshot remained after retraction. All writes used the disposable database.

## Phase 7 ranking baseline and initial Phase 12 benchmark

`issues:map` ranks files on demand from the cached issue and indexed revision, with separate retrieval, graph and history evidence. `issues:map-evaluate` compares the production ranker against changed paths from nine reviewed merged fixes on their base commits. [Commands, scoring and results](RETRIEVAL_EVALUATION.md#issue-to-file-ranking)

The 35 unit tests, 19 disposable PostgreSQL integration tests, TypeScript and the Webpack production build passed. Lint retained five existing warnings. The new integration case checks the CLI, title identifier priority, two-hop expansion, ancestor-only history, semantic mode with a fixture provider, and evaluation metrics. The nine-case live benchmark completed with Git history and produced a relevant top-five hit for five cases. The existing scoring CLI reproduced its previous JSON after the case loader was shared. Live ingestion emitted listener warnings while processing public archives.

## Phase 7 file references and module resolution (2026-11-21)

The parser follows static relative CommonJS bindings and export assignments, named ES module re-exports and bounded star chains. Resolution preserves the original symbol identity, handles cycles and suppresses ambiguous targets. Dynamic loads, computed export access, namespace-object forwarding and full lexical/type analysis remain outside the supported patterns. Re-ingestion populates the new graph edges with the existing schema.

The ranker resolves issue file references against the ingested inventory and reports the matched path separately from retrieved source line ranges. Reviewed public pre-fix snapshots produced a relevant top-five result for seven of nine cases, up from five. Mean reciprocal rank at five improved from 0.370 to 0.593. The benchmark guided the retrieval changes and independent validation remains open. [Ranking methodology and results](RETRIEVAL_EVALUATION.md#issue-to-file-ranking)

The 41 unit tests, 20 isolated PostgreSQL integration tests, TypeScript checks and both production builds passed. Lint retained five existing warnings. The live benchmark completed with the existing archive listener and GitHub MCP shutdown warnings. Database writes were confined to disposable test data.

## Phases 8 and 9 — issue explanations and codebase understanding

Issue detail opens a local Ollama explanation backed by Phase 7 ranked paths, retained line excerpts, static relationships and optional ancestor commit subjects. Migration 0005 caches explanations by issue content, indexed revision, ingestion job and model configuration. Concurrent requests share in-process generation and database uniqueness prevents duplicate cached rows. The cache rejects a result if the issue or snapshot changes before insertion.

Repository pages now provide a searchable symbol directory, symbol detail with connected source and static test imports, and an interactive React Flow graph. Repository chat shares the evidence assembly and citation validator, streaming complete claims after validating their citation IDs. The issue checklist uses cited suggestions and keeps checkbox state in the open page. Citation validation checks the evidence identifiers and locations supplied to Ollama. Interpretation quality still depends on the model and retrieval.

The 45 unit tests, 21 isolated PostgreSQL integration tests, TypeScript and the default Turbopack build passed. Lint retained five existing warnings. Firefox exercised the issue detail and checklist, the cache, symbol filtering, graph-node navigation and streamed chat with the installed `qwen2.5-coder:7b` against a synthetic shipment repository. [Setup and usage](../README.md#explain-an-issue-or-ask-about-code)

## Local identity and Phases 10 and 11

Migration 0006 adds local accounts, hashed expiring sessions, per-account skill profiles, and tracked issues. Sign-in rotates the browser's session, and sign-out revokes it. Every profile and contribution mutation resolves the account from the active session. Contribution writes select by owner and version to protect concurrent edits. Tracking the same issue twice preserves its current status and notes. Entries retain title and difficulty captured at tracking time so they can link to GitHub if an issue leaves the local cache.

Issue detail now links into private progress tracking, and the progress dashboard groups entries by status. Profile edits update fit estimates shown on issue cards and issue detail. The fit calculation uses the current heuristic difficulty, self-reported skill levels, and a language match when both inputs are known. [Account setup and fit formula](../README.md#track-contributions-and-personalize-issue-fit)

The 48 unit tests, 22 disposable PostgreSQL integration tests, TypeScript checks and production build passed. Lint retained five existing warnings. Migration 0006 created its tables on the disposable schema and reran cleanly. Firefox confirmed registration and sign-out, private progress for two accounts, status and notes editing, bookmark removal, and a fixture fit estimate that changed from 40% to 95% after updating the profile.

## Phase 12 — independent golden evaluation

The new `eval` command and the existing development benchmark now share production ingestion, ranking and metric calculations. Nine separately reviewed issue/fix pairs pin pre-fix commits and primary changed files. Reports include per-case targets and results, macro-averaged top-K metrics, the dataset fingerprint, and optional explanation source coverage. Missing reviewed files count against recall. A title-only issue exposed GitHub MCP's omitted-body format, which the issue adapter now accepts as empty.

All 50 unit tests, 22 isolated PostgreSQL integration tests, TypeScript checks and the Turbopack production build passed. Lint retained five existing warnings. The full live benchmark found a relevant top-five file in eight of nine cases with the production graph ranking and nine of nine with keyword retrieval. A two-case local Ollama run exercised the optional explanation report. [Run and interpret the benchmark](RETRIEVAL_EVALUATION.md#independent-golden-dataset)
