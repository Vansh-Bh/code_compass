import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { discoveredRepos } from "@/lib/db/schema";
import { github } from "@/lib/mcp/github-client";

export interface RepoCandidate {
  owner: string;
  name: string;
  description: string | null;
  stars: number;
  language: string | null;
  lastPushedAt: Date | null;
  hasContributing: boolean;
  goodFirstIssueCount: number;
}

const LANGUAGES = ["typescript", "python", "go", "rust"];
const PER_LANGUAGE = 10;
export const STALE_AFTER_MS = 60 * 60 * 1000;

/** Back-off for failed/empty refreshes — don't hammer GitHub every poll. */
const REFRESH_COOLDOWN_MS = 10 * 60 * 1000;

let refreshInFlight: Promise<void> | null = null;
let lastRefreshFinish = 0;
let lastRefreshError: string | null = null;

/**
 * True when the repo ships a CONTRIBUTING.md.
 * GET /repos/{owner}/{repo}/contents/CONTRIBUTING.md → MCP `get_file_contents`.
 */
async function hasContributingFile(owner: string, repo: string): Promise<boolean> {
  return (await github.getFileContents(owner, repo, "CONTRIBUTING.md")).ok;
}

/**
 * Open issues labeled "good first issue".
 * GET /repos/{owner}/{repo}/issues?labels=...&state=open → MCP `list_issues`,
 * whose `totalCount` is the count (no need to page).
 */
async function getGoodFirstIssueCount(owner: string, repo: string): Promise<number> {
  try {
    const { totalCount } = await github.getIssues(owner, repo, {
      state: "open",
      labels: ["good first issue"],
      perPage: 1,
    });
    return totalCount;
  } catch {
    return 0; // transient GitHub/MCP failure — same as the previous `!res.ok` bail.
  }
}

export async function discoverRepos(): Promise<RepoCandidate[]> {
  const seen = new Set<string>();
  const candidates: RepoCandidate[] = [];

  for (const lang of LANGUAGES) {
    let items;
    try {
      const res = await github.searchRepositories(
        `language:${lang} topic:open-source stars:>100`,
        { sort: "updated", perPage: PER_LANGUAGE }
      );
      items = res.items;
    } catch {
      continue; // rate limit / transient failure — same as the previous `!res.ok` skip.
    }

    // `searchRepositories` returns GitHub-REST-shaped items, so the mapping
    // below is unchanged from the raw API days.
    for (const item of items) {
      const key = `${item.owner.login}/${item.name}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const [hasContributing, goodFirstIssueCount] = await Promise.all([
        hasContributingFile(item.owner.login, item.name),
        getGoodFirstIssueCount(item.owner.login, item.name),
      ]);

      candidates.push({
        owner: item.owner.login,
        name: item.name,
        description: item.description,
        stars: item.stargazers_count,
        language: item.language,
        lastPushedAt: item.pushed_at ? new Date(item.pushed_at) : null,
        hasContributing,
        goodFirstIssueCount,
      });
    }
  }

  return candidates;
}

async function performRefresh() {
  try {
    const candidates = await discoverRepos();
    if (candidates.length > 0) {
      const now = new Date();
      await db.delete(discoveredRepos);
      await db.insert(discoveredRepos).values(
        candidates.map((c) => ({
          owner: c.owner,
          name: c.name,
          description: c.description,
          stars: c.stars,
          language: c.language,
          lastPushedAt: c.lastPushedAt,
          goodFirstIssueCount: c.goodFirstIssueCount,
          hasContributing: c.hasContributing,
          fetchedAt: now,
        }))
      );
      lastRefreshError = null;
    } else {
      lastRefreshError = "No repos found";
    }
  } catch (err) {
    lastRefreshError = err instanceof Error ? err.message : "Refresh failed";
    console.error("[discover] refresh failed:", err);
  } finally {
    refreshInFlight = null;
    lastRefreshFinish = Date.now();
  }
}

async function startRefreshIfNeeded(): Promise<{ refreshing: boolean }> {
  if (refreshInFlight) return { refreshing: true };

  // Cooldown: don't re-fire discovery immediately after a failure.
  if (
    lastRefreshError &&
    Date.now() - lastRefreshFinish < REFRESH_COOLDOWN_MS
  ) {
    return { refreshing: false };
  }

  const newest = await db
    .select({ fetchedAt: discoveredRepos.fetchedAt })
    .from(discoveredRepos)
    .orderBy(sql`${discoveredRepos.fetchedAt} desc`)
    .limit(1);
  const stale =
    newest.length === 0 ||
    Date.now() - newest[0].fetchedAt.getTime() > STALE_AFTER_MS;

  if (stale && !refreshInFlight) {
    refreshInFlight = performRefresh();
    return { refreshing: true };
  }
  return { refreshing: false };
}

/**
 * Non-blocking status check: returns current repos + whether a background
 * refresh is in progress. Concurrent callers share one in-flight run.
 */
export async function getDiscoverStatus(): Promise<{
  repos: typeof discoveredRepos.$inferSelect[];
  refreshing: boolean;
  error: string | null;
}> {
  const rows = await db.select().from(discoveredRepos);

  const { refreshing } = await startRefreshIfNeeded();

  // Return whatever in-flight state is live *now*; the client polls to pick up changes.
  return {
    repos: rows,
    refreshing: refreshing || !!refreshInFlight,
    error: lastRefreshError,
  };
}