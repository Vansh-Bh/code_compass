import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { jobs, repos } from "@/lib/db/schema";

/** The repository row serializes concurrent enqueue requests. */
export async function enqueueIngestion(owner: string, name: string, force = false) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner.toLowerCase() + "/" + name.toLowerCase()}, 0))`);
    const [known] = await tx.select().from(repos).where(sql`lower(${repos.owner}) = ${owner.toLowerCase()} AND lower(${repos.name}) = ${name.toLowerCase()}`).limit(1);
    if (!known) await tx.insert(repos).values({ owner, name }).onConflictDoNothing();
    const [repo] = await tx.select().from(repos)
      .where(sql`lower(${repos.owner}) = ${owner.toLowerCase()} AND lower(${repos.name}) = ${name.toLowerCase()}`).for("update");
    const [active] = await tx.select().from(jobs).where(and(eq(jobs.repoId, repo.id),
      eq(jobs.type, "ingest"), inArray(jobs.status, ["pending", "running"]))).orderBy(jobs.id).limit(1);
    if (active) return { repo, job: active, skipped: true };
    if (repo.status === "ready" && !force) {
      const [job] = await tx.select().from(jobs).where(eq(jobs.repoId, repo.id)).orderBy(sql`${jobs.id} desc`).limit(1);
      return { repo, job, skipped: true };
    }
    const [job] = await tx.insert(jobs).values({ repoId: repo.id }).returning();
    const [pending] = await tx.update(repos).set({ status: "pending" }).where(eq(repos.id, repo.id)).returning();
    return { repo: pending, job, skipped: false };
  });
}
