# Phase 9 — Codebase Understanding UI: Design Doc

## Goal
Repo overview page, symbol drill-down, code path visualization, a grounded Q&A chat, and an onboarding checklist per issue.

## Builds On
Everything from Phases 1–8: `repos`, `symbols`, `symbol_edges`, `searchSimilar`, `assembleContext`/`generate`.

## New Database Tables
None — this phase is UI reading existing data.

## New Files
```
app/repo/[owner]/[name]/symbol/[id]/page.tsx
app/repo/[owner]/[name]/chat/page.tsx
app/api/chat/route.ts        # streaming
lib/graph/toReactFlow.ts     # symbol_edges -> nodes/edges transform
```

## New API Routes
| Route | Method | Purpose |
|---|---|---|
| `/api/chat` | POST | Streaming Q&A scoped to a repo |

## Setup
1. `npm i reactflow`
2. `lib/graph/toReactFlow.ts` — converts `symbol_edges` rows (via `lib/graph/traverse.ts`) into React Flow's node/edge format.
3. Symbol drill-down page — queries `symbol_edges` for a given `symbol_id`, shows callers/callees/tests.
4. Chat route — streaming response (`ReadableStream` or the Vercel AI SDK's `streamText`), reusing `searchSimilar` (Phase 5) and the context-assembly logic from `lib/explain/assembleContext.ts` (Phase 8) — for a free-form question instead of a fixed issue.

## Integration
Reuses existing modules rather than duplicating retrieval/context logic — the chat is essentially Phase 8's pipeline with a different "issue."

## Done When
You can visually explore the real code graph for a repo, click into a symbol and see actual callers/callees, and ask the chat a free-form question and get a grounded, streamed, cited answer.

## What NOT to Build Yet
No progress tracking (Phase 10), no personalization (Phase 11) — those are separate, unrelated concerns.
