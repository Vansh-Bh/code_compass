# Phase 6 — Issue Intelligence: Design Doc

## Goal
Fetch open issues and score their difficulty from a small set of measurable signals.

## Builds On
`lib/mcp/github-client.ts` (Phase 2).

## New Database Tables
```ts
issues {
  id, repo_id -> repos.id, number, title, body,
  labels: jsonb, state, clarity_score, difficulty_score, fetched_at
}
```

## New Files
```
lib/scoring/difficulty.ts
app/api/issues/refresh/route.ts
```
Plus an issues section added to `app/repo/[owner]/[name]/page.tsx`.

## New API Routes
| Route | Method | Purpose |
|---|---|---|
| `/api/issues/refresh` | POST | Re-fetch and re-score issues for a repo |

## Setup
1. `issues` schema + migration.
2. Fetch issues via the Phase 2 MCP client.
3. `lib/scoring/difficulty.ts` — one structured-output LLM call per issue for a clarity score (validate with `zod`), combined with cheap heuristics: affected-file count from similar past PRs, presence of beginner labels.
4. `difficulty = w1·clarity_score + w2·file_count_signal + w3·label_signal` — start with roughly equal weights.

## Integration
Runs on its own trigger (refresh button or cron), independent of the code-analysis pipeline — issues change faster than code. Rendered as a list on the repo overview page.

## Done When
The repo overview page shows real open issues with a difficulty score that roughly matches your own judgment when you manually check a handful.

## What NOT to Build Yet
No file ranking/mapping yet (Phase 7), no explanation generation yet (Phase 8).
