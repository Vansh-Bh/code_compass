# Issue intelligence

This milestone adds real GitHub issues to repository overviews, including repositories that have never been ingested. It is independent of source ingestion, retrieval and embeddings. No paid API or generative model is used.

## Use it

1. Stop old app/worker processes and apply the additive upgrade:

   ```sh
   npm run db:migrate
   ```

2. Restart the app with `npm run dev` (and the ingestion worker if needed).
3. Open a repository from discovery (or `/repo/<owner>/<name>`) and click **Refresh issues** in its Open issues section. Ingestion and embedding generation are not required.

A successful refresh caches the open list and timestamp. The UI shows the total count and lists 100 issues per page, ordered by difficulty estimate. Titles link to GitHub, and each card shows a text preview, labels, and expandable scoring reasons. Refresh failures leave the old data visible and display a retryable error. An empty successful response is distinct from never having fetched issues.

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

Phase 6B adds saved PR evidence and a pilot evaluation of the heuristic against reviewed historical fixes. A generative clarity scorer requires a separate local-model decision. File mapping, explanations, chat and personalization remain separate phases.


## Save PR evidence and review an association

Apply `npm run db:migrate` (migration 0004) and restart the app. The repository must already be saved; refresh its issues first. Saving evidence is explicit:

```sh
npm run issues:pr -- lingdojo/kana-dojo 34145 --save
```

Inspect the PR and issue yourself. Only if you confirm their association, run:

```sh
npm run issues:pr -- lingdojo/kana-dojo 34145 --save --issue 34129 --confirm --note "Reviewed the PR diff against this issue"
```

Use the actual issue number and your own review note. The issue must be cached in the same repository. A mention alone never creates a link. Confirmation is a local manual association, not proof that GitHub closed the issue. Open/unmerged PRs can be linked but remain clearly marked; they are not completed historical fixes. PR review notes and timestamps record local review actions independently of contributor accounts.

The command fetches and validates the full PR before opening a write transaction, then atomically upserts evidence and any explicit review. Failures preserve existing evidence and associations. `pr_evidence` stores the latest successful snapshot; `issue_pr_reviews` stores the exact snapshot, fingerprint, note and time approved for each issue/PR pair. Repeated saves reuse identity. Changed evidence makes an existing review stale until explicitly confirmed again; its prior snapshot stays available. Source re-ingestion and missing-open issue updates do not erase these records. Deleting the repository cascades to them.

## Browse issues and manage reviews

**Open** shows the latest open snapshot. **Previously open** shows cached issues absent from that snapshot, including issues that were closed, deleted, or transferred. Use the issue link to check its current status on GitHub. Issues that have never appeared in an open snapshot are outside this view. Both lists page independently at 100 issues per page. If a refresh moves an issue between views, its review follows it.

Expand a reviewed PR to see its reviewed commits, merge state, note, and first 20 changed paths. **Edit note** updates the note on the existing confirmation. Its approved snapshot, original review time, and any stale warning are preserved. To confirm the latest evidence, rerun the CLI with `--save --issue NUMBER --confirm --note REASON` after reviewing it. **Retract association** prompts for confirmation and removes the link for that issue. The saved PR evidence and its reviews on other issues stay available. When another tab or the CLI changes a review before you submit, reload the page to see the current review.

The page shows up to 1,000 reviewed associations for the visible issues. Standalone saved snapshots remain queryable in the database. Review controls use the app's existing single-user local model and require migration 0004 only.

## Scoring evaluation on merged fixes

Run `npm run --silent issues:evaluate > /tmp/codecompass-issue-evaluation.json` using the existing GitHub MCP configuration. The command reads each closed issue and collects the complete merged PR diff metadata through the production evidence collector. It calls the same `scoreDifficulty` function used by issue refresh and reports reasons, file paths, base/head commits and the reviewer notes. The versioned set pins the issue title, body and sorted label names by SHA-256, plus both PR commit IDs. If any input changes or GitHub returns an incomplete response, the command exits nonzero with no JSON report. This evaluation requires no database or model.

The November 20, 2026 pilot sampled nine public issue/fix pairs from Preact, Express and the Express documentation site. One reviewer read each issue and the merged diff before running the scorer. The reviewer checked that the patch addressed the issue and looked for a closing reference with a matching close event or a maintainer confirmation on the issue. The checks excluded unmerged PRs and a tracking issue whose work spanned several PRs.

Clarity was rated **minimal** when the title carried the report, **actionable** when prose identified the requested behavior and where to act, and **detailed** when a reproduction, concrete steps or a worked example showed the problem and intended result. Fix scope was rated **small** for straightforward, localized or repeated edits, **moderate** for focused behavior or validation changes requiring compatibility or regression checks, and **involved** for changes to asynchronous state transitions or several runtime paths. Scope describes the landed change and its technical context. The sample uses issue text and labels as fetched during review, which may reflect edits after the fix. It is a single-reviewer convenience sample with no measured contributor effort.

| Issue and merged fix | Reviewed clarity | Clarity score | Reviewed scope | Difficulty score | Diff files |
| --- | --- | ---: | --- | ---: | ---: |
| Preact debug declaration [#4952](https://github.com/preactjs/preact/issues/4952) · [PR #4957](https://github.com/preactjs/preact/pull/4957) | Minimal | 0 | Small | 60 | 2 |
| Preact JSX declarations [#4980](https://github.com/preactjs/preact/issues/4980) · [PR #4981](https://github.com/preactjs/preact/pull/4981) | Detailed | 70 | Moderate | 50 | 5 |
| Preact error recovery [#3449](https://github.com/preactjs/preact/issues/3449) · [PR #4880](https://github.com/preactjs/preact/pull/4880) | Detailed | 70 | Moderate | 50 | 3 |
| Preact Suspense loop [#4933](https://github.com/preactjs/preact/issues/4933) · [PR #4939](https://github.com/preactjs/preact/pull/4939) | Detailed | 40 | Involved | 50 | 3 |
| Preact render document [#4500](https://github.com/preactjs/preact/issues/4500) · [PR #4851](https://github.com/preactjs/preact/pull/4851) | Detailed | 40 | Involved | 30 | 7 |
| Express cookie expiration [#4851](https://github.com/expressjs/express/issues/4851) · [PR #5792](https://github.com/expressjs/express/pull/5792) | Actionable | 40 | Moderate | 50 | 4 |
| Express multiple links [#2729](https://github.com/expressjs/express/issues/2729) · [PR #4885](https://github.com/expressjs/express/pull/4885) | Detailed | 40 | Moderate | 50 | 3 |
| Express guide links [#2140](https://github.com/expressjs/expressjs.com/issues/2140) · [PR #2141](https://github.com/expressjs/expressjs.com/pull/2141) | Detailed | 50 | Small | 30 | 10 |
| Express `req.is()` docs [#2038](https://github.com/expressjs/expressjs.com/issues/2038) · [PR #2042](https://github.com/expressjs/expressjs.com/pull/2042) | Actionable | 20 | Small | 30 | 2 |

Each comparison counts pairs with different reviewed levels. Equal measured values count as ties. These pairs share cases and are descriptive.

| Comparison | Agreed | Reversed | Tied |
| --- | ---: | ---: | ---: |
| Clarity score and reviewed clarity | 17 | 0 | 3 |
| Difficulty score and reviewed fix scope | 10 | 10 | 6 |
| Changed-file count and reviewed fix scope | 16 | 8 | 2 |

- The sparse declaration issue received the highest difficulty score because the heuristic adds uncertainty for a short description. The involved render-document change tied the smallest score because it carried a beginner label.
- File references included an encoded sandbox path and a type declaration in a different repository. No case triggered the four-reference difficulty signal or carried a recognized complexity label. The pilot leaves both weights untested.
- Ten localized documentation edits had the largest file count. Suspense changed three files and required reasoning about several asynchronous states. Raw file count overstates repeated edits and misses some runtime complexity.

The product still uses heuristic-v1. A larger set with independent reviews and more examples per label and fix type is needed before tuning the weights.
