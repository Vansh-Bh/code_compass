export const dynamic = "force-dynamic";

import Link from "next/link";
import { db } from "@/lib/db/client";
import { discoveredRepos, repos as ingestedRepos } from "@/lib/db/schema";
import { discoverRepos } from "@/lib/github/discover";
import { sql, eq } from "drizzle-orm";
import { IngestChip } from "./IngestChip";

const STALE_AFTER_MS = 60 * 60 * 1000;

/** Enriched card data — always uses the freshest star count available. */
interface CardRepo {
  id: number;
  owner: string;
  name: string;
  description: string | null;
  stars: number;
  language: string | null;
  lastPushedAt: Date | null;
  ingested: boolean;
}

async function getRepos(): Promise<CardRepo[]> {
  const newest = await db
    .select({ fetchedAt: discoveredRepos.fetchedAt })
    .from(discoveredRepos)
    .orderBy(sql`${discoveredRepos.fetchedAt} desc`)
    .limit(1);

  const isStale =
    newest.length === 0 ||
    Date.now() - newest[0].fetchedAt.getTime() > STALE_AFTER_MS;

  if (isStale) {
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
  }

  const discovered = await db.select().from(discoveredRepos);

  // Fetch the ingestion status + latest star count for all ingested repos.
  const ingested = await db
    .select({
      owner: ingestedRepos.owner,
      name: ingestedRepos.name,
      status: ingestedRepos.status,
      stars: ingestedRepos.stars,
    })
    .from(ingestedRepos)
    .where(eq(ingestedRepos.status, "ready"));

  const ingestedMap = new Map(ingested.map((r) => [`${r.owner}/${r.name}`, r]));

  return discovered.map((d) => {
    const key = `${d.owner}/${d.name}`;
    const ing = ingestedMap.get(key);
    return {
      id: d.id,
      owner: d.owner,
      name: d.name,
      description: d.description,
      // Use the ingestion stars if they exist — they're the freshest data we have.
      stars: ing?.stars ?? d.stars,
      language: d.language,
      lastPushedAt: d.lastPushedAt,
      ingested: !!ing,
    };
  });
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
            <div
              key={repo.id}
              className="flex flex-col rounded-xl border bg-card p-5 hover:border-primary transition-colors"
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <Link
                  href={`/repo/${repo.owner}/${repo.name}`}
                  className="font-semibold text-sm leading-tight hover:underline"
                >
                  {repo.owner}/{repo.name}
                </Link>
                <div className="flex items-center gap-2 shrink-0">
                  {repo.language && (
                    <span className="text-xs bg-secondary text-secondary-foreground rounded-full px-2 py-0.5">
                      {repo.language}
                    </span>
                  )}
                  {repo.ingested ? (
                    <Link
                      href={`/repo/${repo.owner}/${repo.name}`}
                      className="text-xs rounded-full bg-green-500/15 text-green-600 px-2 py-0.5 hover:underline"
                    >
                      Ingested
                    </Link>
                  ) : (
                    <IngestChip owner={repo.owner} name={repo.name} />
                  )}
                </div>
              </div>

              {repo.description && (
                <p className="text-xs text-muted-foreground line-clamp-2 mb-3 flex-1">
                  {repo.description}
                </p>
              )}

              <Link
                href={`/repo/${repo.owner}/${repo.name}`}
                className="flex items-center gap-3 text-xs text-muted-foreground hover:text-foreground"
              >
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
              </Link>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
