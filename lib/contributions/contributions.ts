import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { contributions, issues, repos } from "@/lib/db/schema";
import { contributionStatuses, maxNotesLength, type ContributionStatus } from "./types";

export function contributionEdits(form: FormData) {
  const status = contributionStatuses.find(value => value === form.get("status"));
  const notes = form.get("notes");
  if (!status || typeof notes !== "string" || notes.length > maxNotesLength || notes.includes("\0")) return;
  return { status, notes };
}

export async function trackIssue(userId: number, issueId: number) {
  const [issue] = await db.select({ repoId: issues.repoId, issueNumber: issues.number, issueTitle: issues.title,
    difficultyScore: issues.difficultyScore }).from(issues).where(eq(issues.id, issueId));
  if (!issue) return false;
  await db.insert(contributions).values({ userId, ...issue })
    .onConflictDoNothing({ target: [contributions.userId, contributions.repoId, contributions.issueNumber] });
  return true;
}

export async function trackedIssueStatus(userId: number, repoId: number, issueNumber: number) {
  const [entry] = await db.select({ status: contributions.status }).from(contributions)
    .where(and(eq(contributions.userId, userId), eq(contributions.repoId, repoId), eq(contributions.issueNumber, issueNumber)));
  return entry?.status;
}

export async function listContributions(userId: number) {
  return db.select({
    id: contributions.id, status: contributions.status, notes: contributions.notes, version: contributions.version,
    issueNumber: contributions.issueNumber, title: sql<string>`coalesce(${issues.title}, ${contributions.issueTitle})`,
    difficulty: sql<number>`coalesce(${issues.difficultyScore}, ${contributions.difficultyScore})`,
    cachedIssueId: issues.id, owner: repos.owner, name: repos.name,
  }).from(contributions).innerJoin(repos, eq(repos.id, contributions.repoId))
    .leftJoin(issues, and(eq(issues.repoId, contributions.repoId), eq(issues.number, contributions.issueNumber)))
    .where(eq(contributions.userId, userId)).orderBy(desc(contributions.updatedAt), desc(contributions.id));
}

function ownedVersion(userId: number, id: number, version: number) {
  return and(eq(contributions.userId, userId), eq(contributions.id, id), eq(contributions.version, version));
}

export async function updateContribution(userId: number, id: number, version: number, values: {
  status: ContributionStatus; notes: string;
}) {
  const [updated] = await db.update(contributions).set({
    ...values, version: sql`${contributions.version} + 1`, updatedAt: sql`now()`,
  }).where(ownedVersion(userId, id, version)).returning({ id: contributions.id });
  return Boolean(updated);
}

export async function removeContribution(userId: number, id: number, version: number) {
  const [removed] = await db.delete(contributions).where(ownedVersion(userId, id, version)).returning({ id: contributions.id });
  return Boolean(removed);
}
