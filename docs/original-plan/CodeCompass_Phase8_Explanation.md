# Phase 8 — AI Explanation Layer (RAG): Design Doc

## Goal
Given the ranked files from Phase 7, generate a structured, evidence-cited explanation of the issue and where/how to fix it.

## Builds On
`rankFiles` (Phase 7), `symbols`/`symbol_edges` (Phases 3–4), Git history.

## New Database Tables
```ts
explanations {
  id, issue_id -> issues.id, content: jsonb, evidence: jsonb, created_at
}
```

## New Files
```
lib/explain/assembleContext.ts
lib/explain/generate.ts
app/api/issues/[id]/explain/route.ts
app/repo/[owner]/[name]/issues/[number]/page.tsx
```

## New API Routes
| Route | Method | Purpose |
|---|---|---|
| `/api/issues/[id]/explain` | GET | Rank files → assemble context → generate explanation, cached |

## Setup
1. `lib/explain/assembleContext.ts` — pulls symbol summaries, graph neighbors, and relevant commit messages for the top-ranked files.
2. `lib/explain/generate.ts` — structured-output prompt: what the issue means, where it lives, the code path, why these files matter, what to learn first, where to start. Require every claim to cite a specific file/line/commit from the assembled context.
3. Cache the result in `explanations` keyed by `issue_id` so repeat views don't regenerate.
4. Route chains: `rankFiles` → `assembleContext` → `generate` → cache → return. Consider streaming the explanation while ranked files render immediately, if you want it to feel faster.

## Integration
This is the first phase where the "evidence-grounded, no hallucinated architecture" principle actually gets implemented in code, not just stated as a goal.

## Done When
Opening an issue produces a coherent explanation whose every specific claim traces back to something in the assembled context, and a second view of the same issue loads instantly from cache.

## What NOT to Build Yet
No chat interface (Phase 9), no graph visualization — this phase is scoped to one issue's explanation only.
