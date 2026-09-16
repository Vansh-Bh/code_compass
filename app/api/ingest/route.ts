import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { repos, jobs } from "@/lib/db/schema";
import { runIngestion } from "@/lib/ingest/pipeline";
import { github } from "@/lib/mcp/github-client";
import { eq, sql } from "drizzle-orm";

/**
 * Repo metadata (`defaultBranch`, `license`, `stars`) fetched through the MCP
 * client instead of the raw GitHub API.
 */
async function fetchRepoMetadata(owner: string, name: string) {
  const { defaultBranch, license, stars } = await github.getRepository(owner, name);
  return { defaultBranch, license, stars };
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

    // Check if repo already exists. If ?force=true is passed, re-ingest even
    // when ready (for populating symbols after a Phase upgrade, for example).
    const url = new URL(request.url);
    const force = url.searchParams.get("force") === "true";

    const [existing] = await db
      .select()
      .from(repos)
      .where(
        sql`${repos.owner} = ${owner} AND ${repos.name} = ${name}`
      )
      .limit(1);

    if (existing?.status === "ready" && !force) {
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