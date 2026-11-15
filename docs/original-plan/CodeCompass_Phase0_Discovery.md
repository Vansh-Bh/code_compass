# Phase 0 — Cold-start Discovery: Design Doc

## Goal
A landing list of repos worth contributing to, using cheap heuristics only — the front door for someone with no repo in mind.

## Builds On
Nothing — this is the first phase. Includes one-time project bootstrap.

## One-Time Project Bootstrap
```
npx create-next-app@latest codecompass --typescript --tailwind --app
cd codecompass
npx shadcn@latest init
npm i drizzle-orm pg
npm i -D drizzle-kit
```
Provision a Postgres instance (Supabase or Neon). Put the connection string in `.env.local` as `DATABASE_URL`. Create a GitHub PAT (read-only, public repo scope) as `GITHUB_TOKEN` — raises rate limit from 60/hr to 5,000/hr.

## New Database Tables
```ts
discovered_repos {
  id, owner, name, description, stars, language,
  last_pushed_at, fetched_at
}
```

## New Files
```
lib/db/schema.ts          # first table goes here
lib/db/client.ts
lib/github/discover.ts
app/api/discover/route.ts
app/discover/page.tsx
```

## New API Routes
| Route | Method | Purpose |
|---|---|---|
| `/api/discover` | GET | Cheap-heuristic repo list |

## Setup
1. Run `npx drizzle-kit push` after defining `discovered_repos`.
2. `lib/github/discover.ts` — call GitHub Search API (`GET /search/repositories`) filtered by language/topic, then check each candidate for `CONTRIBUTING.md` and open `good first issue` labels.
3. `app/api/discover/route.ts` — runs the above, upserts into `discovered_repos` with `fetched_at`. Treat rows older than ~1 hour as stale and re-fetch.
4. `app/discover/page.tsx` — card grid reading from the cache table.

## Integration
Each repo card links to `/repo/[owner]/[name]` — the Phase 1 entry point (a stub route is fine until Phase 1 exists). This phase only ever touches its own cache table.

## Done When
Visiting `/discover` shows a real, current list of repos with visible good-first-issue signals, and reloading within an hour doesn't re-hit the GitHub API.

## What NOT to Build Yet
No MCP (raw GitHub REST is fine here), no repo detail page beyond a placeholder link, no parsing of any kind.
