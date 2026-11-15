# Phase 12 — Evaluation Harness: Design Doc

## Goal
Measure whether your issue-to-code ranking is actually good, with real numbers.

## Builds On
`rankFiles` (Phase 7) directly — not a reimplementation of it.

## New Database Tables
None — the golden dataset is a plain JSON file, not a DB table.

## New Files
```
golden-dataset.json
scripts/eval.ts
```

## New API Routes
None — this is a standalone script, run manually.

## Setup
1. Hand-build `golden-dataset.json` with 5–10 entries: `{ repo, issue_number, expected_files: [...] }`, verified by you manually reading the issue and the eventual real fix.
2. `scripts/eval.ts` — imports the **actual** `lib/mapping/rankFiles.ts` module (never a duplicate or mocked version), runs it against each golden entry, computes Recall@K, MRR, Precision@K, and prints a report.
3. Run with `npx tsx scripts/eval.ts`.

## Integration
Calls production code directly so you're always evaluating what you actually ship, not a stand-in for it.

## Done When
Running the script prints real Recall@K/MRR/Precision@K numbers for your golden set, and you can re-run it after changing any ranking weight to see whether the change actually helped.

## What NOT to Build Yet
Nothing — this is the last phase. From here, further work is retuning weights/signals based on what this harness tells you.
