import { and, eq, exists } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { issues, issuePRReviews, prEvidence } from "@/lib/db/schema";
import { isReviewNote } from "./review-note";

export type ReviewChange = { type: "edit"; note: string } | { type: "retract" };

type ReviewTarget = {
  repoId: number;
  issueId: number;
  id: number;
  fingerprint: string;
  reviewedAt: Date;
  note: string;
};

export async function editPRReview(target: ReviewTarget, change: ReviewChange): Promise<string | null> {
  if (change?.type !== "retract" && change?.type !== "edit") {
    return "Choose a review action.";
  }
  if (change.type === "edit" && !isReviewNote(change.note)) {
    return "Enter a review note of 1–2,000 characters.";
  }
  // Match the displayed review so concurrent edits, retractions and re-reviews
  // cannot be silently overwritten by a form from an earlier page render.
  const filter = and(
    eq(issuePRReviews.id, target.id),
    eq(issuePRReviews.issueId, target.issueId),
    eq(issuePRReviews.fingerprint, target.fingerprint),
    eq(issuePRReviews.reviewedAt, target.reviewedAt),
    eq(issuePRReviews.note, target.note),
    exists(db.select({ id: issues.id }).from(issues)
      .innerJoin(prEvidence, and(eq(prEvidence.id, issuePRReviews.evidenceId), eq(prEvidence.repoId, issues.repoId)))
      .where(and(eq(issues.id, issuePRReviews.issueId), eq(issues.repoId, target.repoId)))),
  );
  const [updated] = change.type === "edit"
    ? await db.update(issuePRReviews).set({ note: change.note.trim() }).where(filter).returning({ id: issuePRReviews.id })
    : await db.delete(issuePRReviews).where(filter).returning({ id: issuePRReviews.id });
  return updated ? null : "This review has changed or was retracted. Reload the page to see its current state.";
}
