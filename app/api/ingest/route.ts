import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { repos, jobs } from "@/lib/db/schema";
import { runIngestion } from "@/lib/ingest/pipeline";
import { eq, sql } from "drizzle-orm";

const GITHUB_API = "https://api.github.com";

function githubHeaders(): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(process.env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {}),
  };
}

async function fetchRepoMetadata(owner: string, name: string) {
  const res = await fetch(`${GITHUB_API}/repos/${owner}/${name}`, {
    headers: githubHeaders(),
  });
  if (!res.ok) {
    throw new Error(`GitHub returned ${res.status} for ${owner}/${name}`);
  }
  const data = await res.json();
  return {
    defaultBranch: data.default_branch ?? null,
    license: data.license?.spdx_id ?? null,
    stars: data.stargazers_count ?? 0,
  };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const owner = String(body?.owner ?? "").trim();
    const name = String(body?.name ?? "").trim();

    if (!owner || !name) {
      return NextResponse.json(
        { error: "owner and name are required" },
        { status: 400 }
      );
    }

    // If already ready, don't re-ingest.
    const [existing] = await db
      .select()
      .from(repos)
      .where(
        sql`${repos.owner} = ${owner} AND ${repos.name} = ${name}`
      )
      .limit(1);

    if (existing?.status === "ready") {
      const [job] = await db
        .select({ id: jobs.id, status: jobs.status })
        .from(jobs)
        .where(eq(jobs.repoId, existing.id))
        .orderBy(sql`${jobs.id} desc`)
        .limit(1);
      return NextResponse.json({ repo: existing, job, skipped: true });
    }

    const meta = await fetchRepoMetadata(owner, name);

    const [repo] = await db
      .insert(repos)
      .values({
        owner,
        name,
        defaultBranch: meta.defaultBranch,
        license: meta.license,
        stars: meta.stars,
        status: "pending",
      })
      .onConflictDoUpdate({
        target: [repos.owner, repos.name],
        set: {
          defaultBranch: sql`excluded.default_branch`,
          license: sql`excluded.license`,
          stars: sql`excluded.stars`,
          status: "pending",
        },
      })
      .returning();

    const [job] = await db
      .insert(jobs)
      .values({ repoId: repo.id, type: "ingest", status: "pending" })
      .returning();

    // Run the pipeline inline (dev: synchronous, fine for a single user).
    const result = await runIngestion(job.id);

    return NextResponse.json({ repo, job, result, skipped: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}