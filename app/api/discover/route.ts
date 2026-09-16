export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { discoveredRepos, repos as ingestedRepos } from "@/lib/db/schema";
import { getDiscoverStatus } from "@/lib/github/discover";
import { eq } from "drizzle-orm";

export async function GET() {
  const { repos, refreshing, error } = await getDiscoverStatus();

  // Fetch ingested status so the page can show "Ingested" badges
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

  const enriched = repos.map((r) => {
    const key = `${r.owner}/${r.name}`;
    const ing = ingestedMap.get(key);
    return {
      ...r,
      stars: ing?.stars ?? r.stars,
      ingested: !!ing,
    };
  });

  return NextResponse.json({ repos: enriched, refreshing, error });
}
