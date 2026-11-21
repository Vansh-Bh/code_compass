# CodeCompass

CodeCompass helps developers discover open-source repositories, inspect their code, and find issues to contribute to. It includes issue-to-file mapping, local cited explanations and chat, and private contribution tracking with a personalized fit estimate.

## Current capabilities

- GitHub repository discovery with contribution signals and an hourly cache.
- Queued ingestion with a separate worker, repository locking, restart recovery and atomic analysis replacement.
- Tree-sitter TS/JS symbol extraction, static code relationships and caller/callee traversal.
- Retained source/doc chunks with commit SHAs, content hashes and exact line ranges.
- PostgreSQL keyword search and optional local Ollama semantic search with resumable indexing.
- Independent GitHub issue refresh, cached open lists and explainable no-LLM difficulty/clarity signals.
- Local accounts, private status and notes for tracked issues, and a skill profile that powers issue fit estimates.
- Versioned SQL upgrades, regression tests and isolated database integration tests.

Search runs through terminal commands and supplies evidence for repository chat. The default project scope excludes recognizable reference and generated content and reduces overlapping passages. Unsupported queries can still rank unrelated files. [Audit](docs/CODEBASE_AUDIT.md) · [Roadmap](docs/UPDATED_ROADMAP.md) · [Progress](docs/DEVELOPMENT_PROGRESS.md)

## Setup

Requires Node.js 24+, npm, a PostgreSQL database with pgvector available, and a GitHub token. The worker/migration/indexer connection must use direct PostgreSQL or session pooling; transaction pooling cannot preserve session advisory locks. Ollama is optional for keyword-only use.

### Environment and dependencies

```sh
npm ci
cp .env.local.example .env.local
```

Replace the database/token placeholders in `.env.local`. `GITHUB_TOKEN` is passed to the GitHub MCP server as `GITHUB_PERSONAL_ACCESS_TOKEN`; use a token with read access to the repositories you want to analyze. Keep credentials and `.env.local` out of Git.

### GitHub MCP server

```sh
bash scripts/download-github-mcp-server.sh
```

The app detects the downloaded `bin/github-mcp-server`, or falls back to Docker if the binary is missing. Command overrides are documented in the environment template. Runtime MCP logs are local and ignored by Git. GitHub searches, issue/PR listing and contribution-guide checks use MCP; archives, pinned commit lookup and a metadata fallback use REST.

### Database: new installation

First run this in your database provider's SQL editor:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

Then initialize the current schema and record the additive upgrades:

```sh
npx drizzle-kit push
npm run db:migrate
```

`drizzle.config.ts` loads `.env.local`. The base schema must exist before `db:migrate`; migration 0001 upgrades existing tables rather than bootstrapping them. If your database host cannot provide pgvector, the current full schema cannot be initialized there.

### Database: existing installation

Stop the old worker, then run:

```sh
npm run db:migrate
```

This loads `.env.local`, applies pending SQL files in `migrations/`, and records their checksums in `codecompass_migrations`. Reruns skip recorded files; editing an applied file is rejected. SQL and its history entry commit together. Existing manually applied additive migrations can be recorded on the first run. Review changes before using `drizzle-kit push` against an existing database.

### Run the app and worker

In separate project terminals:

```sh
npm run dev
```

```sh
npm run worker
```

Visit `http://localhost:3000`; `/` redirects to `/discover`. Open a repository and click **Ingest** or **Re-ingest**. The API returns HTTP 202 for active jobs; the worker fetches metadata and builds the snapshot. `npm run worker -- --once` scans unfinished jobs once and exits. Use a supervised worker process in production.

## Search

Find your repository ID in the database SQL editor:

```sql
SELECT id, owner, name FROM repos;
```

For example, if its ID is `19`:

```sh
npm run search -- 19 "authentication"
```

For optional semantic search, install/start [Ollama](https://ollama.com/download), then:

```sh
ollama pull nomic-embed-text
npm run embed -- 19
npm run search:compare -- 19 "how does a user sign in"
```

Both search commands default to project code/docs, excluding recognizable archive/research, license, fixture and generated material. Results include a `corpus` label and preserve original file/line/revision evidence. Up to two distinct passages/file are returned after overlap suppression. No migration or re-indexing is needed for this policy.

```sh
# Include reference/generated content, keeping evidence diversification:
npm run search:compare -- 19 "authentication" --all
# Reproduce the original corpus and ranking without diversification:
npm run search:compare -- 19 "authentication" --raw
```

See [retrieval evaluation](docs/RETRIEVAL_EVALUATION.md) for actual before/after checks and limitations. Search results are suggestions, not generated answers or proof that a feature exists.

No paid API key is required. Existing retained chunks can be embedded without re-ingesting GitHub. Re-running `embed` resumes missing batches. `EMBED_ON_INGEST=true` optionally indexes after successful worker ingestion. See [local semantic setup and recovery](docs/LOCAL_SEMANTIC_SEARCH.md) for model/context limits, profile handling and connection recovery.

## Pages and API

| Entry point | Purpose |
| --- | --- |
| `/discover` | Repository cards and contribution signals |
| `/repo/{owner}/{name}` | Analysis status, searchable symbols and cached issues |
| `/account` | Create an account, sign in or sign out |
| `/contributions` | Private status and notes for tracked issues |
| `/profile` | Languages and skill levels used in fit estimates |
| `GET /api/discover` | Cached discovery results and refresh state |
| `POST /api/ingest` | Queue `{ "owner": "...", "name": "..." }`; `?force=true` requests re-ingestion |
| `GET /api/jobs/{id}/status` | Job status and errors |
| `POST /api/issues/refresh` | Refresh open issues using `{ "owner": "expressjs", "name": "serve-static" }` or a stored `{ "repoId": 19 }` |

## Project structure

```text
app/                   Next.js pages, ingestion controls and API handlers
components/ui/         Shared UI components
lib/
  db/                  Schema, PostgreSQL pool and migration runner
  github/              Discovery/cache logic
  mcp/                 GitHub MCP transport and wrappers
  ingest/              Classification, queue and atomic snapshot pipeline
  parser/queries/      Tree-sitter symbol and relationship queries
  graph/               Relationship resolution and traversal
  retrieval/           Source/doc chunking and keyword search
  embeddings/          Local Ollama adapter, indexing and cosine search
  issues/              MCP issue validation and independent refresh
  scoring/             Deterministic issue signal scoring
scripts/               Worker, migration/search commands and diagnostics
migrations/            Additive versioned SQL upgrades
tests/                Parser, retrieval, provider and database regressions
docs/                 Architecture audit, roadmap, progress and setup
  original-plan/       Unmodified historical Phase 0–12 plans
```

## Verification and diagnostics

```sh
npm test
npm run lint
npx tsc --noEmit --incremental false
npm run build
```

The default Turbopack build hit a worker-port restriction in the development execution environment. `npm run build -- --webpack` passed; the default bundler configuration has not been changed. Database tests require an isolated database: [test setup](docs/DEVELOPMENT_PROGRESS.md#reproducing-tests).

Useful manual diagnostics:

```sh
node scripts/probe-grammar.mjs
node --import ./scripts/node-register.mjs scripts/probe-modules.ts owner/name
node --import ./scripts/node-register.mjs scripts/verify-graph.ts owner/name
node --import ./scripts/node-register.mjs scripts/reingest.ts owner/name
```

The re-ingestion script queues work; keep the worker running separately. Keep `package-lock.json`, migrations, tests, documentation, `AGENTS.md` and `CLAUDE.md` versioned. Credentials, downloaded binaries/models, logs and repository copies stay local under the `.gitignore` rules.


## Open issues (Phase 6A)

Run `npm run db:migrate` to apply migration 0003, restart the app, then click **Refresh issues** on a repository page. This works before ingestion: the first successful refresh saves the repository identity and issues without queuing ingestion or generating embeddings. The list shows labels, GitHub links, a last-refresh timestamp, low-confidence difficulty/clarity signals and their reasons. Scores are uncalibrated heuristics; no LLM or paid API is used. The refresh supports up to 1,000 open issues and preserves previous data on failure. See [issue intelligence setup and scoring](docs/ISSUE_INTELLIGENCE.md).

## Inspect pull-request evidence

Run `npm run issues:pr -- expressjs/serve-static 247` (substitute the repository and PR number). For a JSON file: `npm run --silent issues:pr -- expressjs/serve-static 247 > /tmp/pr-evidence.json`. This reads GitHub through MCP and reports commit IDs, changed files and issue mentions. No ingestion or migration is needed. Reports do not change difficulty scores; mentions are not verified closing relationships. See [development progress](docs/DEVELOPMENT_PROGRESS.md).

PR evidence can now be saved with `--save` after applying migration 0004. Explicit issue associations require `--issue NUMBER --confirm --note "your review reason"`; confirmed evidence appears under visible issue cards. See [saving and review instructions](docs/ISSUE_INTELLIGENCE.md#save-pr-evidence-and-review-an-association).

On the repository page, switch to **Previously open** to find retained issues absent from the latest open snapshot. Expand a reviewed PR to edit its note or retract the association. [Review controls and issue views](docs/ISSUE_INTELLIGENCE.md#browse-issues-and-manage-reviews)

Run `npm run --silent issues:evaluate` to compare the production scoring heuristic with nine reviewed merged fixes. The command reads public GitHub data through MCP and emits JSON with scores, reasons, reviewed scope and commit-pinned changed files. See the [evaluation rubric and results](docs/ISSUE_INTELLIGENCE.md#scoring-evaluation-on-merged-fixes).

## Map an issue to files

After ingesting a repository and refreshing its issues, run `npm run --silent issues:map -- REPO_ID ISSUE_NUMBER --limit 5`. The output lists candidate paths, matched issue file references, retrieval and graph evidence, optional commit history, and the indexed revision. Re-ingest existing snapshots to add CommonJS and ES module re-export edges. [Mapping commands and benchmark](docs/RETRIEVAL_EVALUATION.md#issue-to-file-ranking)

## Explain an issue or ask about code

Apply the explanation-cache migration and install the default local generation model.

```sh
npm run db:migrate
ollama pull qwen2.5-coder:7b
```

Start Ollama and restart the app. `GENERATION_BASE_URL` defaults to `http://localhost:11434`. Set `GENERATION_MODEL` to another installed local model to change the generator. Model names and prompts form part of the cache identity, so use a new local tag when replacing a model whose cached explanations should be regenerated.

- Open a cached issue from the repository overview to load its explanation and onboarding checklist. Citation links open excerpts and relationships tied to the indexed commit. The cache also accounts for issue edits and re-ingestion.
- Search the overview's symbol list by name or file. Open a symbol to inspect its source, callers, callees, test imports, and a traversable graph.
- Select **Ask about the code** to stream answers with citations. Chat works with keyword retrieval and also uses local semantic search when the repository's embeddings are available. Follow-up questions use recent turns from the open page.

To include commit subjects in issue evidence, set `GENERATION_HISTORY_ROOT` to a directory with Git checkouts under `OWNER/REPO`. The checkout needs the indexed commit and its history. The ranker uses matching ancestor commits from the indexed revision.

Each generated claim must carry an ID from the supplied evidence, and invalid IDs are rejected before display or caching. The local model still decides whether the evidence supports its interpretation. Open citations to verify behavior before making a change.

## Track contributions and personalize issue fit

Run `npm run db:migrate` to apply migration 0006. Open **Account** and create a local username and password. Each account has its own tracked issues, notes, and skill profile. Use HTTPS for a production deployment.

- Open a cached issue and select **Track this issue**. The **Progress** page groups tracked issues by status and lets you update private notes, move entries between groups, or remove a bookmark.
- In **Profile**, enter languages and rate your backend, Git, and open-source experience. The repository issue list and issue detail display your updated fit estimate. Your profile can be edited or removed there.

Fit combines self-reported readiness and the issue's existing difficulty estimate. Readiness uses backend, Git, and open-source levels with weights of 40%, 30%, and 30%. The score starts at 65 and adjusts by 0.55 points per point of readiness above or below estimated difficulty. When both your languages and the repository's primary language are known, a match adds 8 points and a mismatch subtracts 8 points. The result is rounded and bounded to 0–100. Treat the percentage as a heuristic estimate.

## Evaluate issue-to-file ranking

With a disposable PostgreSQL database configured in `TEST_DATABASE_URL` and GitHub MCP available, run `npm run --silent eval > /tmp/codecompass-golden.json`. The report scores nine reviewed issue/fix pairs against pre-fix snapshots. Use `--k` to select the cutoff and `--explain` to measure how often the local model receives and cites the reviewed files. [Dataset, setup, and metric definitions](docs/RETRIEVAL_EVALUATION.md#independent-golden-dataset)
