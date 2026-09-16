# CodeCompass

Navigate the open source landscape. CodeCompass helps developers find repositories worth contributing to, using contribution-readiness signals like `good first issue` labels and `CONTRIBUTING.md` guides.

## Phases

| Phase | Name | Status |
|---|---|---|
| 0 | Cold-start Discovery | ✅ Done |
| 1 | Single-Repo Ingestion | ✅ Done |
| 2 | MCP Transport Layer | ✅ Done |

### Phase 0 — Cold-start Discovery
A landing list of repos worth contributing to, using cheap heuristics only. Searches GitHub for repos with `good first issue` / `help wanted` signals, checks each candidate, and caches the list in Postgres for 1 hour before re-fetching.

### Phase 1 — Single-Repo Ingestion
Paste (or click into) a repo → downloads a tarball, classifies every file, and shows the classification breakdown. Builds the `repos` / `repo_files` / `jobs` foundation that later phases hang off.

### Phase 2 — MCP Transport Layer
All GitHub API calls now route through the official [GitHub MCP Server](https://github.com/github/github-mcp-server) via the Model Context Protocol. A singleton client (`lib/mcp/github-client.ts`) spawns the MCP server once over stdio and exposes typed wrappers for each tool. No downstream schema, route, or UI changes — purely a transport swap.

## Setup

### 1. Environment

Copy `.env.local.example` to `.env.local` and fill in the values:

```bash
cp .env.local.example .env.local
```

- **`DATABASE_URL`** — a Postgres connection string (Neon, Supabase, or local). Get a free one at [neon.tech](https://neon.tech).
- **`GITHUB_TOKEN`** — a GitHub PAT with `public_repo` scope ([create one here](https://github.com/settings/tokens)). Raises the API rate limit from 60/hr to 5,000/hr and is passed to the MCP server as `GITHUB_PERSONAL_ACCESS_TOKEN`.

### 2. GitHub MCP Server (Phase 2)

All GitHub calls go through the official GitHub MCP Server. The app auto-detects how to spawn it:

```bash
# Preferred: download the standalone binary into ./bin
scripts/download-github-mcp-server.sh
```

If the binary isn't present, the client falls back to `docker run -i --rm ghcr.io/github/github-mcp-server` (Docker daemon required). Override the spawn command yourself with `GITHUB_MCP_COMMAND` / `GITHUB_MCP_ARGS` (or `GITHUB_MCP_BINARY` / `GITHUB_MCP_LOG_FILE` for the default suite) — see `.env.local.example`.

Verify the wiring by running the server and hitting `/discover`: every MCP tool call is logged to `.runtime/github-mcp-commands.log`.

### 3. Push the database schema

```bash
npx drizzle-kit push
```

(Load `.env.local` first if your shell doesn't pick it up: `dotenv -e .env.local -- npx drizzle-kit push`.)

### 4. Run the dev server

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
  mcp/
    github-client.ts   # Phase 2: singleton GitHub MCP client (spawns the server once)
  github/
    discover.ts        # Phase 0: repo discovery, now via MCP tool calls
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
scripts/
  download-github-mcp-server.sh  # Phase 2: fetch + verify the MCP binary
drizzle.config.ts
```

## Tech Stack

- **Next.js 16** (App Router, TypeScript, Turbopack)
- **Tailwind CSS** + **shadcn/ui**
- **Drizzle ORM** + **PostgreSQL** (Neon)
- **GitHub MCP Server** via **@modelcontextprotocol/sdk** (search, issues, PRs, file contents, metadata — Phase 2)

## Next Up

Phase 3 — deeper repo analysis / qualification scoring on top of the ingested file data.