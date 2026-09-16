"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { IngestChip } from "./IngestChip";

interface CardRepo {
  id: number;
  owner: string;
  name: string;
  description: string | null;
  stars: number;
  language: string | null;
  lastPushedAt: Date | null;
  goodFirstIssueCount: number;
  hasContributing: boolean;
  ingested: boolean;
}

interface DiscoverResponse {
  repos: {
    id: number;
    owner: string;
    name: string;
    description: string | null;
    stars: number;
    language: string | null;
    lastPushedAt: string | null;
    goodFirstIssueCount: number;
    hasContributing: boolean;
    ingested: boolean;
  }[];
  refreshing: boolean;
  error: string | null;
}

const POLL_MS = 2000;
const MAX_POLLS = 30; // 60s max

function Skeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col rounded-xl border bg-card p-5 animate-pulse"
        >
          <div className="h-4 bg-muted rounded w-3/4 mb-2" />
          <div className="h-3 bg-muted rounded w-full mb-1" />
          <div className="h-3 bg-muted rounded w-2/3 mb-4" />
          <div className="h-3 bg-muted rounded w-1/3" />
        </div>
      ))}
    </div>
  );
}

export default function DiscoverPage() {
  const [repos, setRepos] = useState<CardRepo[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  async function fetchRepos() {
    try {
      const res = await fetch("/api/discover", { cache: "no-store" });
      const data: DiscoverResponse = await res.json();

      const cards = data.repos.map((r) => ({
        ...r,
        lastPushedAt: r.lastPushedAt ? new Date(r.lastPushedAt) : null,
      }));

      setRepos(cards);
      setRefreshing(data.refreshing);
      setError(data.error);

      // Fetch ingested status for all repos
      if (cards.length > 0) {
        const keys = cards.map((r) => `${r.owner}/${r.name}`);
        // We don't have a direct API for batch ingested status, so we just
        // keep the last-known state. The badge shows correctly on re-mount
        // because the client page always fetches fresh data.
      }

      return data.refreshing;
    } catch {
      setRefreshing(false);
      return false;
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    let polls = 0;

    async function loop() {
      const stillRefreshing = await fetchRepos();
      polls++;
      if (!mountedRef.current || !stillRefreshing || polls >= MAX_POLLS) return;
      pollRef.current = setTimeout(loop, POLL_MS);
    }

    loop();

    // Re-fetch on window focus (user navigates back from repo page after ingesting)
    function onFocus() {
      polls = 0;
      loop();
    }
    window.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);

    return () => {
      mountedRef.current = false;
      if (pollRef.current) clearTimeout(pollRef.current);
      window.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  return (
    <main className="max-w-5xl mx-auto px-4 py-10">
      {/* Header row with indicator */}
      <div className="flex items-start justify-between gap-4 mb-2">
        <h1 className="text-3xl font-bold">Discover Repos</h1>
        {refreshing && (
          <span className="flex items-center gap-2 text-sm text-muted-foreground bg-muted rounded-full px-3 py-1 animate-pulse shrink-0">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            Fetching new repos…
          </span>
        )}
      </div>
      <p className="text-muted-foreground mb-8">
        Open-source projects with good first issues — updated hourly.
      </p>

      {error && !refreshing && (
        <p className="text-sm text-destructive mb-4">Refresh failed: {error}</p>
      )}

      {repos === null ? (
        <Skeleton />
      ) : repos.length === 0 ? (
        <p className="text-muted-foreground">
          No repos found. Check your GitHub token and database connection.
        </p>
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

              <div className="flex flex-wrap items-center gap-2 mb-3 text-xs">
                <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 text-green-600 px-2 py-0.5">
                  🚨 {repo.goodFirstIssueCount.toLocaleString()}{" "}
                  {repo.goodFirstIssueCount === 1 ? "good first issue" : "good first issues"}
                </span>
                {repo.hasContributing && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-secondary text-secondary-foreground px-2 py-0.5">
                    📖 contributing guide
                  </span>
                )}
              </div>

              <Link
                href={`/repo/${repo.owner}/${repo.name}`}
                className="flex items-center gap-3 text-xs text-muted-foreground hover:text-foreground"
              >
                <span>⭐ {repo.stars.toLocaleString()}</span>
                {repo.lastPushedAt && (
                  <span>
                    pushed{" "}
                    {repo.lastPushedAt.toLocaleDateString("en-US", {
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
