import { eq, and, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { issues, repos } from "@/lib/db/schema";
import { github } from "@/lib/mcp/github-client";
import { parseIssuePage } from "./types";
import { scoreDifficulty } from "@/lib/scoring/difficulty";

export class IssueRefreshError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

/** Fetch all pages before replacing the open snapshot. Bound the work rather
 * than treating a truncated/failed response as proof that issues were closed. */
export async function refreshIssues(target: number | { owner: string; name: string }) {
  let identity: { owner: string; name: string } | undefined;
  if (typeof target === "number") {
    if (!Number.isSafeInteger(target) || target <= 0 || target > 2147483647) throw new IssueRefreshError("Invalid repository ID", 400);
  } else {
    const owner = typeof target?.owner === "string" ? target.owner.trim().toLowerCase() : "";
    const name = typeof target?.name === "string" ? target.name.trim().toLowerCase() : "";
    if (!/^[a-z0-9](?:[a-z0-9-]{0,38})$/.test(owner) || !/^[a-z0-9_.-]{1,100}$/.test(name) || [".", ".."].includes(name)) {
      throw new IssueRefreshError("Valid owner and name are required", 400);
    }
    identity = { owner, name };
  }
  return db.transaction(async (tx) => {
    let repoId: number;
    if (identity) {
      // Share the enqueue identity lock so refresh and ingestion cannot create
      // different rows for the same case-insensitive GitHub repository.
      const identityLock = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${identity.owner + "/" + identity.name}, 0)) AS locked`);
      if (!identityLock.rows[0].locked) throw new IssueRefreshError("Repository is busy; retry shortly", 409);
      const [known] = await tx.select({ id: repos.id }).from(repos)
        .where(sql`lower(${repos.owner}) = ${identity.owner} AND lower(${repos.name}) = ${identity.name}`).limit(1);
      if (known) repoId = known.id;
      else {
        // Identity only: no archive, source files, embeddings or ingestion job.
        // This row is rolled back too if GitHub cannot provide a complete list.
        const [created] = await tx.insert(repos).values(identity).returning({ id: repos.id });
        repoId = created.id;
      }
    } else repoId = target as number;
    const lock = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(73424, ${repoId}::integer) AS locked`);
    if (!lock.rows[0].locked) throw new IssueRefreshError("Issue refresh is already running", 409);
    const [repo] = await tx.select().from(repos).where(eq(repos.id, repoId));
    if (!repo) throw new IssueRefreshError("Repository not found", 404);
    const seen = new Set<number>(), cursors = new Set<string>();
    const collected: typeof issues.$inferInsert[] = [];
    const started = Date.now();
    let after: string | undefined;
    let complete = false;
    let expectedTotal: number | undefined;
    for (let page = 0; page < 10; page++) {
      const response = parseIssuePage(await github.getIssues(repo.owner, repo.name, { state: "OPEN", perPage: 100, after }));
      expectedTotal ??= response.totalCount;
      if (response.totalCount !== expectedTotal) throw new Error("Open issue count changed during refresh; retry to preserve a complete snapshot");
      if (Date.now() - started > 90000) throw new Error("Issue refresh exceeded its time budget; previous data preserved");
      for (const issue of response.issues) {
        if (issue.state !== "open") throw new Error("GitHub returned a non-open issue for an open refresh");
        if (seen.has(issue.number)) continue;
        seen.add(issue.number);
        collected.push({ repoId, number: issue.number, title: issue.title, body: issue.body,
          labels: issue.labels.map((label) => label.name), state: "open", ...scoreDifficulty(issue), fetchedAt: new Date() });
      }
      if (!response.pageInfo.hasNextPage) { complete = true; break; }
      if (!response.issues.length || !response.pageInfo.endCursor || cursors.has(response.pageInfo.endCursor)) throw new Error("GitHub issue pagination did not advance; previous data preserved");
      after = response.pageInfo.endCursor; cursors.add(after);
    }
    if (!complete) throw new Error("Repository exceeds the 1,000-issue refresh limit; previous data preserved");
    if (seen.size !== expectedTotal) throw new Error("GitHub returned an incomplete issue list; previous data preserved");
    const now = new Date();
    await tx.update(issues).set({ state: "not_open" }).where(and(eq(issues.repoId, repoId), eq(issues.state, "open")));
    for (let i = 0; i < collected.length; i += 100) {
      await tx.insert(issues).values(collected.slice(i, i + 100).map((row) => ({ ...row, fetchedAt: now }))).onConflictDoUpdate({
        target: [issues.repoId, issues.number],
        set: { title: sql`excluded.title`, body: sql`excluded.body`, labels: sql`excluded.labels`, state: "open",
          clarityScore: sql`excluded.clarity_score`, difficultyScore: sql`excluded.difficulty_score`, signals: sql`excluded.signals`, fetchedAt: now },
      });
    }
    await tx.update(repos).set({ issuesRefreshedAt: now }).where(eq(repos.id, repoId));
    return { repoId, openCount: collected.length, refreshedAt: now };
  });
}
