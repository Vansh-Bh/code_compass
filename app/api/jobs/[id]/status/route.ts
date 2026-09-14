import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { jobs, repos } from "@/lib/db/schema";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: idRaw } = await params;
  const id = Number(idRaw);
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: "invalid job id" }, { status: 400 });
  }

  const [job] = await db
    .select({
      id: jobs.id,
      status: jobs.status,
      error: jobs.error,
      repoId: jobs.repoId,
      updatedAt: jobs.updatedAt,
      type: jobs.type,
    })
    .from(jobs)
    .where(eq(jobs.id, id));

  if (!job) {
    return NextResponse.json({ error: "job not found" }, { status: 404 });
  }

  const [repo] = await db
    .select({
      id: repos.id,
      owner: repos.owner,
      name: repos.name,
      status: repos.status,
      stars: repos.stars,
      license: repos.license,
      defaultBranch: repos.defaultBranch,
    })
    .from(repos)
    .where(eq(repos.id, job.repoId));

  return NextResponse.json({ job, repo });
}