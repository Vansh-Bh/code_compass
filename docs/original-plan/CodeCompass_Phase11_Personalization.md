# Phase 11 — Contributor Personalization: Design Doc

## Goal
A per-user fit score, combining a skill profile with issue difficulty.

## Builds On
`issues.difficulty_score` (Phase 6).

## New Database Tables
```ts
user_profiles {
  id, user_id, languages: jsonb,
  backend_level, git_level, open_source_level
}
```

## New Files
```
app/profile/page.tsx
lib/scoring/fit.ts
```

## New API Routes
None — a form + server action for saving the profile.

## Setup
1. Schema + migration.
2. A simple form page for skill levels.
3. `lib/scoring/fit.ts` — `fit_score = combine(user_profiles, issues.difficulty_score)`, reusing the shape of the Phase 6 scoring function.

## Integration
Pure read of two existing tables at issue-list render time — no new pipeline step, nothing else changes.

## Done When
The issue list shows a personalized fit percentage that visibly changes when you edit your profile.

## What NOT to Build Yet
Nothing further within this phase — it's meant to be the easiest one, reusing everything built already.
