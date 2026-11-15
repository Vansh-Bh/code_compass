# Phase 10 — In-App Progress Tracking: Design Doc

## Goal
Track your own contribution progress inside the app — no external tool.

## Builds On
`repos` (Phase 1), `issues.number` (Phase 6) — loosely referenced, no strict FK required.

## New Database Tables
```ts
contributions {
  id, user_id, repo_id -> repos.id, issue_number,
  status: 'bookmarked'|'analyzing'|'in_progress'|'pr_opened'|'merged'|'abandoned',
  notes, difficulty_score, fit_score, created_at, updated_at
}
```

## New Files
```
app/contributions/page.tsx
lib/contributions/actions.ts   # server actions: create/update status
```

## New API Routes
None — plain Next.js server actions called directly from the UI, no dedicated route needed for simple CRUD.

## Setup
1. Schema + migration.
2. Server actions for create/update.
3. A "Track this" button added to the issue page (from Phase 8/9).
4. `app/contributions/page.tsx` — status-grouped list for the current user.

## Integration
Standalone — nothing else in the pipeline depends on this table, so it can be built any time after Phase 1 exists.

## Done When
Clicking "Track this" on an issue creates a row, and `/contributions` shows it grouped by status and lets you edit status/notes.

## What NOT to Build Yet
No personalization scoring (Phase 11) — this phase is pure tracking, not scoring.
