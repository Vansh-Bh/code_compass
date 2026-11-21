import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repos, issues, prEvidence, issuePRReviews } from "@/lib/db/schema";
import { collectPREvidence, type PREvidenceSource } from "./pr-evidence";
import { isReviewNote } from "./review-note";

/** Fetch before opening a write transaction. A failed fetch never overwrites evidence. */
export async function savePREvidence(source: PREvidenceSource, owner: string, name: string, number: number,
  review?: { issueNumber: number; confirmed: boolean; note: string }) {
  if (review && (!review.confirmed || !Number.isSafeInteger(review.issueNumber) || review.issueNumber <= 0
    || !isReviewNote(review.note))) throw new Error("Review requires a positive issue number, explicit confirmation and a note (1–2,000 characters)");
  const report = await collectPREvidence(source, owner, name, number);
  const [normalizedOwner, normalizedName] = report.repository.split("/");
  const { fetchedAt, ...content } = report;
  const fingerprint = createHash("sha256").update(JSON.stringify(content)).digest("hex");
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${report.repository}, 0))`);
    const [repo] = await tx.select().from(repos).where(sql`lower(${repos.owner})=${normalizedOwner} AND lower(${repos.name})=${normalizedName}`).limit(1);
    if (!repo) throw new Error("Repository is not saved yet. Refresh its issues first.");
    const [issue] = review ? await tx.select().from(issues).where(and(eq(issues.repoId, repo.id), eq(issues.number, review.issueNumber))) : [];
    if (review && !issue) throw new Error("Issue is not cached for this repository. Refresh issues first.");
    const [saved] = await tx.insert(prEvidence).values({ repoId: repo.id, number, fingerprint, report, fetchedAt: new Date(fetchedAt) })
      .onConflictDoUpdate({ target: [prEvidence.repoId, prEvidence.number], set: { fingerprint, report, fetchedAt: new Date(fetchedAt) } }).returning();
    if (review && issue) await tx.insert(issuePRReviews).values({ issueId: issue.id, evidenceId: saved.id,
      fingerprint, report, note: review.note.trim(), reviewedAt: new Date() }).onConflictDoUpdate({ target: [issuePRReviews.issueId, issuePRReviews.evidenceId],
      set: { fingerprint, report, note: review.note.trim(), reviewedAt: new Date() } });
    return { report, savedId: saved.id, reviewedIssue: review?.issueNumber ?? null };
  });
}
