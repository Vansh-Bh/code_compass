# Phase 2 — MCP Integration: Design Doc

## Goal
Replace the raw GitHub API calls from Phases 0–1 with calls through the official GitHub MCP server — this is your first MCP project, done early while the surrounding problem is still simple.

## Builds On
`lib/github/discover.ts` (Phase 0) and the metadata fetch in Phase 1's ingestion route.

## New Database Tables
None.

## New Files
```
lib/mcp/github-client.ts
```

## New API Routes
None new — existing routes just change their implementation underneath.

## Setup
1. `npm i @modelcontextprotocol/sdk`
2. Run the GitHub MCP server (Docker image or binary) as a local process, configured with `GITHUB_TOKEN`.
3. `lib/mcp/github-client.ts` — a singleton MCP client connecting once (stdio or SSE transport per the server's docs), exposing typed wrappers: `searchRepositories()`, `getIssues()`, `getPullRequests()`, matching the return shapes your existing code already expects.
4. Swap call sites in `lib/github/discover.ts` and the Phase 1 metadata fetcher to use this client.

## Integration
Because the wrappers return identical shapes, nothing downstream (schemas, routes, UI) changes — only the transport layer underneath. That's what makes this safe to do early.

## Done When
`/discover` and `/api/ingest` behave identically from the user's point of view, but you can confirm (via server logs / tool-call traces) that calls are now going through MCP.

## What NOT to Build Yet
Nothing else changes this phase — don't touch parsing, graph, embeddings, or issues yet. This is purely a transport swap.
