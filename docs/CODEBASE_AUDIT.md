# CodeCompass codebase audit

Audit date: 2026-11-15. Scope: all 13 documents in `original-plan/`, application and library source, scripts, configuration, and read-only inspection of the configured PostgreSQL database. This document distinguishes code presence from verified behavior. The working tree already contained Phase 4 changes before this session; those are part of the baseline, not new session work.

Latest correction: 2026-11-16. Issue refresh now retains stored repository IDs and derives owner/name from the current route when needed, covering older/missing button props. Real browser clicks against isolated fixtures verified both identity forms; see the [verification history](DEVELOPMENT_PROGRESS.md).

## Original audit baseline — historical

- Next.js 16.3.5 App Router / React 19 / TypeScript, Tailwind and shadcn/Base UI. `/` and layout metadata still contain starter content. `/discover` is a client-rendered card grid; `/repo/[owner]/[name]` uses server queries and client ingestion/polling controls.
- `lib/db/schema.ts` defines six PostgreSQL tables through Drizzle: `discovered_repos`, `repos`, `repo_files`, `jobs`, `symbols`, `symbol_edges`. `lib/db/client.ts` owns a pg pool. Setup uses `drizzle-kit push`; there is no checked-in migration history.
- `GET /api/discover` reads cached candidates and starts an in-process refresh. `lib/github/discover.ts` searches four languages, checks contribution guides and beginner issue counts, and refreshes after one hour. Concurrent refreshes share a promise; failed refreshes have a ten-minute cooldown.
- `lib/mcp/github-client.ts` lazily spawns the GitHub MCP binary or Docker over stdio. It wraps repository search, issue/PR listing and file contents. Repository metadata falls back to REST; archives always use REST. PR listing currently has no production consumer.
- `POST /api/ingest` fetches metadata, upserts a repository and inserts a job, then **awaits the entire pipeline in the HTTP request**. It is not a background queue. `GET /api/jobs/[id]/status` supports polling, but ingestion controls mostly wait for the synchronous request.
- `lib/ingest/pipeline.ts` downloads/extracts a tarball, classifies files, replaces file rows, parses TS/JS source and test files up to 1 MiB, inserts symbols, resolves relationships, and marks the job/repository complete. Temporary source is deleted at the end. Only file paths/sizes and symbol names/ranges survive.
- `lib/parser/typescript.ts` uses web-tree-sitter 0.25.10 with three prebuilt WASM grammars. Queries extract declarations and calls. `lib/graph/resolve.ts` resolves relationships in memory; `lib/graph/traverse.ts` queries persisted edges with recursive SQL. No user-facing graph consumer exists yet.

## Phase comparison at the original audit

| Phase / original document | Status at audit | Implemented / preserved | Missing, changed, or defective |
| --- | --- | --- | --- |
| [0 Discovery](original-plan/CodeCompass_Phase0_Discovery.md) | Core implemented | Real MCP search, cache table, cards, guide/issue signals; refresh deduplication and cooldown improve the original plan | Fixed language/topic search; candidates need not have beginner issues; cache delete/insert is not atomic; transport errors can become false/zero signals; discovery fetch failures can leave a skeleton visible |
| [1 Ingestion](original-plan/CodeCompass_Phase1_Ingestion.md) | Partial | Metadata, archive extraction, file classification, jobs, overview, re-ingestion and polling | Runs inline instead of durable worker; no concurrency guard/recovery, atomic replacement, retained README/source, dependency inventory or paste-URL form; zero-file re-ingestion can retain old file rows; successful API response carries pre-run repo/job objects |
| [2 MCP](original-plan/CodeCompass_Phase2_MCP.md) | Implemented with deviations | Singleton stdio client and typed wrappers, binary installer, command logging | REST archive and metadata fallback are deliberate exceptions to an all-MCP description; no response validation/reconnect lifecycle; issue cursor information is discarded; file-content wrapper may discard structured content |
| [3 Code intelligence](original-plan/CodeCompass_Phase3_CodeIntelligence.md) | Substantial, incomplete | Persisted TS/TSX/JS symbols and line ranges; arrows, methods, interfaces, imports; test parsing | WASM replaces native Tree-sitter; one ingest job replaces separate parse jobs; baseline misses function expressions and anonymous default declarations; per-file parse failures are only logged; no source retention |
| [4 Code graph](original-plan/CodeCompass_Phase4_CodeGraph.md) | Partial, defective baseline | Schema, five relationship types, relative module lookup, graph pipeline, traversal/debug scripts | Baseline loses import aliases/default/namespace bindings, accepts private declarations as exports, misattributes same-line ownership, misses interface inheritance, and breaks multi-hop reverse traversal; graph exceptions are swallowed; no regression suite |
| [5 Embeddings](original-plan/CodeCompass_Phase5_Embeddings.md) | Not implemented | Symbols provide a starting point | No chunks, retained content, embeddings provider, vector schema, keyword baseline or similarity search |
| [6 Issue intelligence](original-plan/CodeCompass_Phase6_IssueIntelligence.md) | Not implemented | MCP issue listing is used for discovery counts | No issue table, refresh endpoint, validated clarity/difficulty scoring, PR file signals or issue list |
| [7 Issue mapping](original-plan/CodeCompass_Phase7_IssueMapping.md) | Not implemented | Graph foundation exists | No rankFiles, retrieval/history signals, weights or score breakdown |
| [8 Explanation](original-plan/CodeCompass_Phase8_Explanation.md) | Not implemented | No feature implementation | No context assembly, evidence validation, LLM integration, explanation cache, route or issue page |
| [9 UI](original-plan/CodeCompass_Phase9_UI.md) | Partial foundation | Repository overview and first 100 symbols are already visible | No symbol drill-down, graph visualization, grounded chat or onboarding checklist; existing overview is not completion of Phase 9 |
| [10 Progress](original-plan/CodeCompass_Phase10_ProgressTracking.md) | Not implemented | Repository join key exists | No contributions, actions or status UI; user identity is an unstated prerequisite in the original plan |
| [11 Personalization](original-plan/CodeCompass_Phase11_Personalization.md) | Not implemented | No feature implementation | No profile, fit function, difficulty input or identity isolation |
| [12 Evaluation](original-plan/CodeCompass_Phase12_Evaluation.md) | Not implemented | Graph diagnostic scripts are useful developer aids | They are not a ranking harness; no golden dataset, production rankFiles invocation or Recall@K/MRR/Precision@K |

## Original audit observations

Read-only database inspection found all six expected tables, 13 repository rows, and 1,279 edges: 1,015 calls, 237 imports, 25 tested_by, 2 extends. Jobs: 19 done, 1 failed, 2 running. These are point-in-time observations, not proof that running jobs are active or that ready repositories have current analysis. Several ready repositories have zero symbols; no analysis-version marker exists.

Production parser/resolver probes reproduced missing alias/default/namespace calls, false imports/calls to an unexported function, missing extensionless `.mts` resolution, same-line ownership failure, missing interface inheritance and missing function expressions. Reverse traversal's recursive join uses the wrong endpoint. `tested_by` is a test import association, **not execution coverage**.

Baseline checks: `tsc --noEmit --incremental false` passed; all three grammar queries compiled. `npm run lint` failed on the parser's `module` variable with five other warnings. `npm run build` first failed fetching Google Fonts; an escalated retry failed when Turbopack was forbidden to bind a required port. Production build success is not established.

Other gaps to track: no authentication, schema migrations, automated CI/test suite or ranking evaluation; archive ingestion has no size/time budget; generated-file classification is heuristic; replacing files/symbols is nontransactional; arbitrary concurrent ingests can race; WASM/query assets need tracing for standalone deployments. The environment template exists locally but is ignored by `.env*`; README claims only Phases 0–2 and is stale. No tokens or connection strings belong in these documents.

## Current architecture after implementation

The baseline above records the state before the follow-up milestones; it is not the current implementation status. The original plans are preserved unchanged.

- `/` redirects to discovery and the layout identifies CodeCompass. Repository overview and symbol tables remain the main analysis UI.
- `POST /api/ingest` validates identifiers and queues/reuses a job; the separate worker fetches metadata, resolves a commit SHA, downloads that exact archive, classifies files and parses source/tests. Session locks prevent simultaneous analysis of one repo. Restarted workers can resume unfinished job rows; a hung live session still needs an explicit timeout policy.
- File inventory, symbols, graph edges, retained content/chunks, analyzed revision and completion status replace atomically. Metadata/processing status are separate. Failed re-ingestion preserves the last complete analysis; a zero-file snapshot clears old data. Parsing currently holds a long database transaction.
- Parser metadata retains local/import/export names and exact offsets for graph resolution. Functions, variable-bound function expressions/arrows, default declarations, classes, methods, interfaces, imports and generic heritage are supported. Resolution rejects private exports/ambiguous declarations, handles direct relative imports and keeps nested functions within declaration blocks. Traversal follows both directions correctly, bounds depth and avoids cycles. `tested_by` remains an import association, not execution coverage.
- Source/test/doc text is retained up to 1 MiB/file and 20 MiB/repo in sorted path order; invalid UTF-8/NUL content is excluded. Exact line windows (80 lines / 8 KiB) and symbol-linked chunks preserve commit provenance; overlong individual lines are omitted. Overlap between source/symbol chunks is intentional.
- Keyword retrieval uses PostgreSQL English full-text ranking. Optional local Ollama/Nomic embeddings use 768-dimensional pgvector data, isolated profiles and cosine search. Batches resume; incomplete coverage is rejected. Oversized model inputs are subdivided and vectors pooled without truncating retained evidence. Embedding database reads/writes share the lock-owning session, with heartbeats and safe disconnect handling.
- Nine Drizzle tables hold discovery, repos, files, jobs, symbols, edges, retained contents, chunks and embeddings. The SQL migration runner additionally owns `codecompass_migrations`. Initial setup enables pgvector then uses Drizzle push; versioned additive upgrades use `npm run db:migrate` with checksums, locking and transactional history.

## Current phase status and remaining gaps

| Phase | Current status | Material remaining work |
| --- | --- | --- |
| 0 | Core implemented | Discovery cache atomicity, signals and error handling |
| 1 | Phase 1B delivered; full phase partial | Dependency inventory, paste-URL form, archive/time limits, parser diagnostics, shorter transactions |
| 2 | Implemented with deviations | REST archive/revision/metadata exceptions; stronger response validation and issue pagination |
| 3 | Substantial TS/JS support | More syntax/languages and structured parse diagnostics |
| 4 | Direct ESM bindings, static CommonJS and bounded re-export chains | tsconfig aliases, package resolution, dynamic module assignments and complete binding/type analysis |
| 5 | Keyword/local semantic search and corpus/diversity policy implemented | Unsupported queries, ranking tuning and broader evaluation; no search UI |
| 6 | Phase 6A implemented | PR-history file signals, score calibration and optional local-model clarity scoring |
| 7–8 | Ranked file candidates and citation-validated, revision-aware issue explanations | Independent ranking and explanation-quality evaluation |
| 9 | Searchable symbols, graph exploration, streaming code chat and issue onboarding | Broader graph and chat quality evaluation |
| 10–11 | Local accounts, private contribution tracking and profile-based fit estimates | Broader calibration of fit scores |
| 12 | Independent reviewed ranking dataset and optional explanation source coverage | More repository diversity, claim-level factual review and fit calibration |

Initial real-repository comparison ranked archived research HTML, license text and unrelated symbols among matches. The retrieval correction now excludes recognizable reference/generated categories by default and diversifies overlapping evidence, with explicit all/raw modes. It applies at query time to existing stored chunks/vectors and labels result corpora. Exact filters and real before/after checks are in [RETRIEVAL_EVALUATION.md](RETRIEVAL_EVALUATION.md). Unsupported sign-in questions still return unrelated application code; no authentication flow or general search accuracy is claimed. Synthetic synonym tests remain functional checks, not benchmarks.

Accounts isolate profiles and contribution tracking. Deployment-wide authorization, CI automation, archive budgets, standalone parser-asset tracing and large-repository performance remain incomplete. No paid LLM integration is configured. The homepage/assets, environment template, diagnostics and duplicated documentation were cleaned up for repository review. Original plans and shared agent instructions remain versioned.

For milestone history, runtime fixes and test results, see [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md). For priorities/acceptance criteria, see [UPDATED_ROADMAP.md](UPDATED_ROADMAP.md); local model setup is in [LOCAL_SEMANTIC_SEARCH.md](LOCAL_SEMANTIC_SEARCH.md).


## Phase 6A architecture update

Added `issues`, `repos.issues_refreshed_at` and additive migration 0003. A validated MCP adapter preserves cursor metadata and normalizes state/label shapes; `POST /api/issues/refresh` commits a complete bounded open snapshot independently of source ingestion. Owner/name refresh supports never-ingested repositories, creates only an identity on success, and shares the case-insensitive creation lock with ingestion. Repository pages always show the issue section and retain the ingestion action for identities without jobs. Missing open issues become `not_open` rather than fabricating a closed state. Repository pages show cached issues, refresh/error/empty states, labels, GitHub links and stored heuristic reasons. Scores use text structure/labels and explicitly low confidence; original LLM clarity and PR-backed file-count signals are deferred. No paid provider was added. Refresh is synchronous and holds a database transaction during bounded pagination; a durable issue worker remains operational follow-up. See [the issue contract](ISSUE_INTELLIGENCE.md) and [progress](DEVELOPMENT_PROGRESS.md).


Phase 6B now has a bounded, read-only PR evidence CLI in `scripts/pr-evidence.ts` and `lib/issues/pr-evidence.ts`. It validates complete changed-file snapshots through MCP and reports explicit issue mentions with commit provenance. Persistence, verified issue associations and calibration remain incomplete. See the latest progress entry for test evidence.

Phase 6B persistence milestone: migration 0004 adds latest PR snapshots and manually confirmed issue/PR review snapshots. Saving is explicit through the CLI. The overview renders reviewed evidence and detects changed fingerprints; failed collection/transactions preserve prior data. Calibration, automatic similarity, review retraction/editor and closed-issue browsing remain incomplete. No difficulty weights changed.

The [Phase 6B scoring pilot](ISSUE_INTELLIGENCE.md#scoring-evaluation-on-merged-fixes) compares the production heuristic with nine reviewed merged fixes and checks a changed-file-count baseline. The CLI pins issue inputs and PR commits. Product scoring remains on heuristic-v1 pending broader calibration.

The [issue views and review controls](ISSUE_INTELLIGENCE.md#browse-issues-and-manage-reviews) expose previously cached issues, preserve the approved snapshot during note edits and retract associations independently of the saved PR evidence. Repository-scoped, conditional writes reject changes submitted from an outdated form.

Phase 7 adds a CLI-accessible ranker with retrieval, file proximity over persisted symbol edges, and optional ancestor commit matches. The initial Phase 12 benchmark uses reviewed PR base commits. [Ranking behavior and limits](RETRIEVAL_EVALUATION.md#issue-to-file-ranking)
