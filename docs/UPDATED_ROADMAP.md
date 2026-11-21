# CodeCompass updated roadmap

Updated 2026-11-21. Based on the [codebase audit](CODEBASE_AUDIT.md). The [original Phase 0–12 plans](original-plan/) remain historical intent; this file defines current priorities. Implementation and verification history belong in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md).

## Completed foundation

| Milestone | Delivered | Remaining limits |
| --- | --- | --- |
| Phase 0 discovery | Cached repository cards and contribution signals | In-process refresh, heuristic qualification, error handling |
| Phase 2 MCP | GitHub tool wrappers and singleton stdio transport | REST exceptions and response/pagination validation |
| Phase 4A graph correctness | Binding/export validation, exact ownership, inheritance, bounded traversal, static CommonJS and ESM re-export resolution | tsconfig aliases, package resolution, dynamic module assignments and full scope/type resolution |
| Phase 1B reliable ingestion | Queue, separate worker, deduplication, session locks and atomic snapshots | Hung-worker timeout policy, archive budgets and long parsing transactions |
| Phase 5A keyword retrieval | Retained bounded text, immutable revisions, chunks and search | Corpus classification and relevance tuning |
| Phase 5B local embeddings | Local Ollama, pgvector, resumable batches, comparison and disconnect/context recovery | Real-repo ranking quality, dedicated embedding-job UI/scheduling |
| Phase 6A issue intelligence | Validated paginated refresh, cached open lists, independent UI and transparent heuristic signals | PR-backed evidence/calibration, optional local-model clarity, large-repo durable refresh |

No paid API provider is configured. Preserve the user's preference for local/no-paid-API solutions in later phases. Embedding models do not generate issue explanations.

## Next priorities and acceptance criteria

| Priority | Work | Dependencies | Acceptance criteria |
| --- | --- | --- | --- |
| 1 | Retrieval corpus/diversity correction — implemented and verified | Existing keyword/vector search | Distinguish application code from archived research/generated content; reduce duplicate evidence; inspect a small verified set of repo questions before/after; preserve baseline comparisons and evidence citations |
| 2 | Phase 6A snapshots and Phase 6B saved PR evidence, scoring pilot and review controls — implemented | Existing MCP/repo tables; validated pagination; reviewed merged fixes | Preserve issue and reviewed PR snapshots, including after note edits and retractions. Browse cached issues absent from the current open list. Broaden independent evaluation before changing weights. |
| 3 | Phase 7 ranked file candidates and initial Phase 12 benchmark — implemented, including path signals and static module forwarding | Relevant retrieval, issues, graph, commit/PR file history | Rank files with separate retrieval/graph/history components; benchmark against reviewed pre-fix snapshots; validate evidence on independent cases before using rankings for explanations |
| 4 | Phase 8 explanations — implemented | Ranking, retained source, issue/revision identities; local Ollama | Structured claims, validated citation IDs, revision-aware caching and issue detail |
| 5 | Phase 9 understanding UI — implemented | Retrieval, graph and shared explanation context | Symbol drill-down, graph exploration, cited streaming chat and issue onboarding |
| 6 | Local identity and Phases 10–11 — implemented | Issues and issue detail | Account-scoped profiles, contribution statuses and notes, and personalized issue fit estimates |
| 7 | Phase 12 independent evaluation harness — implemented | Production ranking, reviewed fixes and optional local explanations | Reproducible ranking metrics and explanation source coverage on held-out issue/fix pairs |

## Operational work to preserve

- Read installed Next.js guides before framework changes; retain the working Tree-sitter runtime/grammar pairing.
- Use direct PostgreSQL or session pooling for session locks. Do not silently continue writing after an embedding lock connection is lost.
- Apply SQL upgrades with `npm run db:migrate`; initial database setup first enables pgvector and pushes the base schema. Follow [README](../README.md).
- Never run fixture writes against application data. Integration testing uses a disposable `_test` database.
- Address archive download/extraction budgets, hung-worker policy, migration/recovery deployment practices and WASM/query asset tracing before broader deployment.
- Re-ingestion replaces current snapshots and vectors; source retention is bounded and no historical archive is maintained. Model/profile changes require indexing again.
- The default Turbopack build passed outside the sandbox's worker-port restriction. Webpack also passed.

## Scope of the next change

The bounded corpus/diversity correction is delivered: shared query-time categories, project/all/raw modes, overlap suppression and per-file limits. See [before/after checks](RETRIEVAL_EVALUATION.md). Reference noise is removed by default; unsupported queries can still rank unrelated application code. Broader relevance work remains a prerequisite for Phase 7 mapping/Phase 8 explanations.

**Phase 6A is delivered:** cursor pagination, validated issue snapshots, independent refresh before or after ingestion, open-list UI and transparent low-confidence heuristic scoring. First refresh can create an identity without an ingestion job; later ingestion reuses it. See [ISSUE_INTELLIGENCE.md](ISSUE_INTELLIGENCE.md) for bounds and deviations from the original LLM design.

Refresh-button regression coverage now includes older/missing props and current-route identities. Actual browser clicks against the production build with isolated local fixtures verified both existing and never-ingested repositories. Preserve this behavior while adding Phase 6B.

**Phase 6B in progress — related-PR changed-file evidence and scoring calibration**, using actual MCP history/file data and a small manually checked issue set. Preserve no-paid-API behavior; local generative clarity scoring is a separate model decision. Do not introduce explanations, chat or file mapping during that milestone.

Explicit PR evidence collection, persistence and manual association are delivered through the CLI and issue cards. The [scoring pilot](ISSUE_INTELLIGENCE.md#scoring-evaluation-on-merged-fixes) evaluated heuristic-v1 on nine reviewed merged fixes. Difficulty agreed with fix-scope ordering in 10 of 26 pairs, reversed 10 and tied 6. Keep the current weights until a larger, independently reviewed set covers more issue and fix types.

The repository overview now supports browsing previously open cached issues, editing review notes and retracting associations. Note edits preserve reviewed snapshots and stale-review detection. Manual confirmation records a human association.

Phase 7 ranks cached issues against indexed file inventories and uses bounded symbol-graph proximity and optional ancestor history. The ranker recognizes explicit file references, and ingestion follows static CommonJS and ES module re-export chains. The [development benchmark](RETRIEVAL_EVALUATION.md#issue-to-file-ranking) uses nine reviewed pre-fix snapshots. Broader independent evaluation remains open.

Phases 8 and 9 use local Ollama generation over bounded, revision-pinned evidence. Phases 10 and 11 add local accounts, a private progress dashboard, and issue fit estimates that update with the signed-in user's skills. [Account setup and tracking](../README.md#track-contributions-and-personalize-issue-fit)

Phase 12 adds a reviewed golden dataset and a reproducible benchmark. Follow-up evaluation can expand the set across more projects and manually assess the factual support of model claims. [Independent benchmark](RETRIEVAL_EVALUATION.md#independent-golden-dataset)
