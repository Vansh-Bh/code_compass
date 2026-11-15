# Phase 1 — Single-Repo Ingestion: Design Doc

## Goal
Paste (or click into) a repo → fetch metadata, README, CONTRIBUTING → classify every file → detect dependency files.

## Builds On
`GITHUB_TOKEN` from Phase 0 bootstrap. Repo cards from `/discover` link here.

## New Database Tables
```ts
repos {
  id, owner, name, default_branch, license, stars,
  status: 'pending' | 'processing' | 'ready' | 'failed',
  created_at
}

repo_files {
  id, repo_id -> repos.id, path,
  classification: 'source'|'test'|'doc'|'config'|'build'|'generated'|'asset'|'unknown',
  size
}

jobs {
  id, repo_id -> repos.id, type: 'ingest',
  status: 'pending'|'running'|'done'|'failed', error, created_at, updated_at
}
```

## New Files
```
lib/ingest/classify.ts
lib/ingest/pipeline.ts        # job runner — just the 'ingest' step for now
app/api/ingest/route.ts
app/api/jobs/[id]/status/route.ts
app/repo/[owner]/[name]/page.tsx   # basic: name, status, file counts
```

## New API Routes
| Route | Method | Purpose |
|---|---|---|
| `/api/ingest` | POST | Enqueue ingestion job for a repo |
| `/api/jobs/[id]/status` | GET | Poll pipeline progress |

## Setup
1. Download the GitHub tarball (`GET /repos/{owner}/{repo}/tarball/{ref}`) and extract to a temp dir — don't `git clone` inline in a serverless function.
2. Run ingestion as a queued background job: a `jobs` row per repo, a worker function that picks the oldest `pending` job (cron-triggered route, or a local loop in dev).
3. `lib/ingest/classify.ts` — path/extension rules (`*.test.ts` → test, `node_modules/`/`dist/` → generated/ignore).
4. `app/api/ingest/route.ts` creates the `repos` row and the `jobs` row, flips `status` as the job runs.

## Integration
`repos.id` becomes the join key every later phase hangs off. The frontend polls `/api/jobs/[id]/status` to show an "Analyzing…" state.

## Done When
Pasting/clicking a repo creates a `repos` row, downloads and classifies its files into `repo_files`, and status visibly flips `pending → processing → ready` with a real file count shown on the overview page.

## What NOT to Build Yet
No MCP swap yet (raw API is fine, or already done via Phase 0 — up to you), no symbol parsing, no code graph, no embeddings.
