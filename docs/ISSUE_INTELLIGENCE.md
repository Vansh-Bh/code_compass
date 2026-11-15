# Issue intelligence: Phase 6A

This milestone adds real GitHub issues to repository overviews, including repositories that have never been ingested. It is independent of source ingestion, retrieval and embeddings. No paid API or generative model is used.

## Use it

1. Stop old app/worker processes and apply the additive upgrade:

   ```sh
   npm run db:migrate
   ```

2. Restart the app with `npm run dev` (and the ingestion worker if needed).
3. Open a repository from discovery (or `/repo/<owner>/<name>`) and click **Refresh issues** in its Open issues section. Ingestion and embedding generation are not required.

A successful refresh caches the open list and timestamp. The UI displays up to 100 issues ordered by difficulty estimate, shows the total count, and links titles to GitHub. Description previews are plain escaped text. Labels, clarity/difficulty estimates, and expandable scoring reasons are shown. Refresh failures leave the old data visible and display a retryable error. An empty successful response is distinct from never having fetched issues.

## API and persistence

`POST /api/issues/refresh` accepts `{ "owner": "expressjs", "name": "serve-static" }` before or after ingestion. The existing `{ "repoId": 19 }` form is also supported for a stored repository. Supply one form only. It returns `{ repoId, openCount, refreshedAt }`. Invalid JSON/identifiers return 400, a missing stored ID 404, an overlapping refresh or busy repository identity 409, and upstream/incomplete refresh failures 502.

Owner/name refresh trims and normalizes identifiers and reuses existing rows case-insensitively. For a new repository it creates only a repository identity and issue snapshot: no ingestion job, source files or vectors. The identity uses the same creation lock as ingestion, and creation rolls back if refresh fails. The overview continues showing **Ingest this repo** until ingestion is explicitly queued. Visiting a page alone never creates a repository or starts a refresh.

The button uses the stable repository ID when available. Before ingestion, or if older page props lack owner/name, it reads the current dynamic URL parameters. Missing identities are rejected before an HTTP request is made. If upgrading an already-open app page, reload it to load the corrected client code; no extra migration is needed for this button correction.

`issues` stores a stable per-repository issue number, title/body/labels, open-state membership, scores/reasons and fetch time. `repos.issues_refreshed_at` records the last successful complete refresh. Source re-ingestion does not erase issues because their only repository foreign key is `repos.id`.

The GitHub MCP adapter validates fields, handles string/object/GraphQL-node labels, normalizes state casing and retains cursor metadata. Refresh follows `pageInfo.endCursor` until completion, checks counts and cursor progress, and commits only a complete list. Up to ten pages of 100 issues are supported, with a 90-second processing budget checked between requests and 20-second issue-tool request timeouts. Initial MCP process connection time is additional. Large/rapidly changing repositories may require retry or a later background refresh design. Nothing is partially replaced when the bound is exceeded.

A separate per-repo transaction advisory lock serializes issue refreshes. This synchronous HTTP operation holds a database transaction during the bounded MCP pagination, so it is intended for local/small-scale use. It is not the ingestion worker or a durable issue job. Deployments need to allow the configured 120-second route duration and use a direct/session-pooled PostgreSQL connection.

Issues absent from a successful open refresh become `not_open`. This means “not returned in the latest open snapshot”; it does not claim to distinguish closure, deletion or transfer. Reopened issues reuse their row IDs. Partial/malformed responses, cursor loops, count changes, provider failures and database errors preserve rows and the last successful timestamp.

## Scoring contract: heuristic-v1

All estimates have **low confidence** and are uncalibrated. They are sorting aids, not promises about effort or suitability.

Clarity score (0–100) measures visible structure:

- Description at least 100 characters: +20.
- Reproduction wording: +30.
- Both expected and actual/observed wording: +30.
- Recognized file reference or fenced code: +20.

Difficulty starts at 50:

- Recognized beginner label: −20.
- Documentation label: −10.
- Complexity/architecture/breaking-change label: +25.
- At least four distinct file references: +15.
- Clarity below 30: +10 uncertainty.

The final value is bounded to 0–100. File mentions are not verified affected files. Words and labels can be misleading, and the score is not a calibrated probability or a contributor fit score. Reasons and scoring version are stored so later changes can be compared. This replaces the original plan's LLM clarity step for this bounded milestone; it does not implement PR-backed affected-file evidence.

## Verification and next stage

Unit cases cover adapter validation/casing/label shapes and deterministic scoring. Database tests cover pagination, row identity, reopened/missing/empty issues, count/cursor/page-limit failures, concurrency, rollback and endpoint validation. Additional regression cases refresh a never-ingested repository, check that no job/source rows were created, ingest into the same identity while retaining issues, and reject conflicting creation locks or failed first refreshes. Live MCP verification used the public `expressjs/serve-static` repository, storing ten issues only in a disposable database; application records were not changed.

Next: Phase 6B should add related-PR changed-file evidence and calibrate the heuristic against a small manually reviewed issue set. Add list filtering/pagination if needed. A generative clarity scorer requires an explicit local-model decision; embeddings cannot produce those assessments. File mapping, explanations, chat and personalization remain separate phases.
