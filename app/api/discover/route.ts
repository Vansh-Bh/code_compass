export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { discoveredRepos } from "@/lib/db/schema";
import { discoverRepos } from "@/lib/github/discover";
import { sql } from "drizzle-orm";

const STALE_AFTER_MS = 60 * 60 * 1000; // 1 hour

export async function GET() {
  // Check if we have fresh data
  const newest = await db
    .select({ fetchedAt: discoveredRepos.fetchedAt })
    .from(discoveredRepos)
    .orderBy(sql`${discoveredRepos.fetchedAt} desc`)
    .limit(1);

  const isStale =
    newest.length === 0 ||
    Date.now() - newest[0].fetchedAt.getTime() > STALE_AFTER_MS;

  if (!isStale) {
    const rows = await db.select().from(discoveredRepos);
    return NextResponse.json({ repos: rows, cached: true });
  }

  // Fetch fresh data and upsert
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

  const rows = await db.select().from(discoveredRepos);
  return NextResponse.json({ repos: rows, cached: false });
}
