export const dynamic = "force-dynamic";

import Link from "next/link";
import { db } from "@/lib/db/client";
import { discoveredRepos } from "@/lib/db/schema";
import { discoverRepos } from "@/lib/github/discover";
import { sql } from "drizzle-orm";

const STALE_AFTER_MS = 60 * 60 * 1000;

async function getRepos() {
  const newest = await db
    .select({ fetchedAt: discoveredRepos.fetchedAt })
    .from(discoveredRepos)
    .orderBy(sql`${discoveredRepos.fetchedAt} desc`)
    .limit(1);

  const isStale =
    newest.length === 0 ||
    Date.now() - newest[0].fetchedAt.getTime() > STALE_AFTER_MS;

  if (!isStale) {
    return db.select().from(discoveredRepos);
  }

  const candidates = await discoverRepos();
  const now = new Date();

  if (candidates.length > 0) {
    await db.delete(discoveredRepos);
    await db
      .insert(discoveredRepos)
      .values(
        candidates.map((c) => ({
          owner: c.owner,
          name: c.name,
          description: c.description,
          stars: c.stars,
          language: c.language,
          lastPushedAt: c.lastPushedAt,
          fetchedAt: now,
        }))
      );
  }

  return db.select().from(discoveredRepos);
}

export default async function DiscoverPage() {
  const repos = await getRepos();

  return (
    <main className="max-w-5xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-bold mb-2">Discover Repos</h1>
      <p className="text-muted-foreground mb-8">
        Open-source projects with good first issues — updated hourly.
      </p>

      {repos.length === 0 ? (
        <p className="text-muted-foreground">No repos found. Check your GitHub token and database connection.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {repos.map((repo) => (
            <Link
              key={repo.id}
              href={`/repo/${repo.owner}/${repo.name}`}
              className="block rounded-xl border bg-card p-5 hover:border-primary transition-colors"
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <h2 className="font-semibold text-sm leading-tight">
                  {repo.owner}/{repo.name}
                </h2>
                {repo.language && (
                  <span className="shrink-0 text-xs bg-secondary text-secondary-foreground rounded-full px-2 py-0.5">
                    {repo.language}
                  </span>
                )}
              </div>

              {repo.description && (
                <p className="text-xs text-muted-foreground line-clamp-2 mb-3">
                  {repo.description}
                </p>
              )}

              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span>⭐ {repo.stars.toLocaleString()}</span>
                {repo.lastPushedAt && (
                  <span>
                    pushed{" "}
                    {new Date(repo.lastPushedAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
