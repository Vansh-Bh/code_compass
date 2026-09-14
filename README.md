# CodeCompass

Navigate the open source landscape. CodeCompass helps developers find repositories worth contributing to, using contribution-readiness signals like `good first issue` labels and `CONTRIBUTING.md` guides.

## Phases

| Phase | Name | Status |
|---|---|---|
| 0 | Cold-start Discovery | ✅ Done |
| 1 | Single-Repo Ingestion | ✅ Done |

### Phase 0 — Cold-start Discovery
A landing list of repos worth contributing to, using cheap heuristics only. Searches GitHub for repos with `good first issue` / `help wanted` signals, checks each candidate, and caches the list in Postgres for 1 hour before re-fetching.

### Phase 1 — Single-Repo Ingestion
Paste (or click into) a repo → downloads a tarball, classifies every file, and shows the classification breakdown. Builds the `repos` / `repo_files` / `jobs` foundation that later phases hang off.

## Setup

### 1. Environment

Copy `.env.local.example` to `.env.local` and fill in the values:

```bash
cp .env.local.example .env.local
```

- **`DATABASE_URL`** — a Postgres connection string (Neon, Supabase, or local). Get a free one at [neon.tech](https://neon.tech).
- **`GITHUB_TOKEN`** — a GitHub PAT with `public_repo` scope ([create one here](https://github.com/settings/tokens)). Raises the API rate limit from 60/hr to 5,000/hr.

### 2. Push the database schema

```bash
npx drizzle-kit push
```

(Load `.env.local` first if your shell doesn't pick it up: `dotenv -e .env.local -- npx drizzle-kit push`.)

### 3. Run the dev server

```bash
npm run dev
```

## Using it

- **`/discover`** — the Phase 0 repo list. Data refreshes from GitHub at most once per hour. Each card has an **Ingest** button.
- **`/repo/{owner}/{name}`** — Phase 1 repo detail. If not ingested yet, hit **Ingest this repo**; it downloads the repo, classifies every file, and shows a breakdown (source / test / doc / config counts and sizes).
- **`/api/ingest`** (POST `{ "owner": "...", "name": "..." }`) — programmatic ingestion.
- **`/api/jobs/{id}/status`** (GET) — poll job progress.

## Project Structure

```
lib/
  db/
    schema.ts          # Drizzle table definitions (discovered_repos, repos, repo_files, jobs)
    client.ts          # pg Pool + Drizzle client
  github/
    discover.ts        # Phase 0: GitHub Search API + caching
  ingest/
    classify.ts        # Phase 1: path/extension file classification
    pipeline.ts        # Phase 1: tarball download → extract → classify → persist
app/
  api/
    discover/          # GET /api/discover
    ingest/            # POST /api/ingest
    jobs/[id]/status/  # GET /api/jobs/[id]/status
  discover/            # /discover — repo card grid (+ IngestChip)
  repo/[owner]/[name]/ # /repo/{owner}/{name} — detail page, IngestButton, JobPoller
  page.tsx             # Landing page
drizzle.config.ts
```

## Tech Stack

- **Next.js 16** (App Router, TypeScript, Turbopack)
- **Tailwind CSS** + **shadcn/ui**
- **Drizzle ORM** + **PostgreSQL** (Neon)
- **GitHub REST API** (search, metadata, tarball downloads)

## Next Up

Phase 2 — deeper repo analysis on top of the ingested file data.