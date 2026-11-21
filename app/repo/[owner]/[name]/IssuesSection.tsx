import { and, eq, inArray, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import Link from "next/link";
import { FitBadge } from "@/components/understanding/FitBadge";
import { currentUser } from "@/lib/auth/session";
import { repoHref } from "@/lib/understanding/links";
import { db } from "@/lib/db/client";
import { issues, prEvidence, issuePRReviews, type Repo } from "@/lib/db/schema";
import { editPRReview, type ReviewChange } from "@/lib/issues/edit-pr-review";
import { loadProfile, repositoryLanguage } from "@/lib/profile/profile";
import { scoreFit } from "@/lib/scoring/fit";
import { RefreshIssuesButton } from "./RefreshIssuesButton";
import { ReviewControls } from "./ReviewControls";

const PAGE_SIZE = 100;
const MAX_REVIEWS = 1000;
type IssueState = typeof issues.$inferSelect.state;
type IssueViewQuery = { issues?: string | string[]; issuePage?: string | string[] };

async function loadIssuePage(repoId: number, state: IssueState, requestedPage: number) {
  return db.transaction(async (tx) => {
    const filter = and(eq(issues.repoId, repoId), eq(issues.state, state));
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(issues).where(filter);
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(requestedPage, pageCount);
    const rows = await tx.select().from(issues).where(filter).orderBy(issues.difficultyScore, issues.number)
      .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
    const reviews = rows.length ? await tx.select({
      issueId: issuePRReviews.issueId, id: issuePRReviews.id, report: issuePRReviews.report,
      note: issuePRReviews.note, reviewedAt: issuePRReviews.reviewedAt,
      fingerprint: issuePRReviews.fingerprint, currentFingerprint: prEvidence.fingerprint,
    }).from(issuePRReviews).innerJoin(prEvidence, and(eq(prEvidence.id, issuePRReviews.evidenceId), eq(prEvidence.repoId, repoId)))
      .where(inArray(issuePRReviews.issueId, rows.map(row => row.id))).orderBy(issuePRReviews.id).limit(MAX_REVIEWS + 1) : [];
    return { rows, reviews, total, page, pageCount };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function IssuesSection({ repo, owner, name, query }: {
  repo?: Repo; owner: string; name: string; query: IssueViewQuery;
}) {
  const previous = query.issues === "previous";
  const rawPage = typeof query.issuePage === "string" && /^\d+$/.test(query.issuePage) ? Number(query.issuePage) : 1;
  const requestedPage = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const { rows, reviews, total, page, pageCount } = repo
    ? await loadIssuePage(repo.id, previous ? "not_open" : "open", requestedPage)
    : { rows: [], reviews: [], total: 0, page: 1, pageCount: 1 };
  const reviewsByIssue = Map.groupBy(reviews.slice(0, MAX_REVIEWS), review => review.issueId);
  const user = rows.length ? await currentUser() : undefined;
  const profile = user ? await loadProfile(user.id) : undefined;
  const language = profile && repo ? await repositoryLanguage(repo.owner, repo.name) : undefined;
  const repoPath = `/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  function issuePageHref(showPrevious: boolean, number = 1) {
    const params = new URLSearchParams();
    if (showPrevious) params.set("issues", "previous");
    if (number > 1) params.set("issuePage", String(number));
    return `${repoPath}${params.size ? `?${params}` : ""}#issues`;
  }

  return <section id="issues" className="mt-8 scroll-mt-4 rounded-xl border bg-card p-5 space-y-4" aria-labelledby="issues-title">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="issues-title" className="font-semibold">{previous ? "Previously open issues" : "Open issues"} ({total})</h2>
      <RefreshIssuesButton repoId={repo?.id} owner={owner} name={name} />
    </div>
    <nav aria-label="Issue views" className="flex flex-wrap gap-2 text-sm">
      <Link href={issuePageHref(false)} prefetch={false} aria-current={!previous ? "page" : undefined}
        className="rounded-md px-3 py-1.5 hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:font-medium">Open</Link>
      <Link href={issuePageHref(true)} prefetch={false} aria-current={previous ? "page" : undefined}
        className="rounded-md px-3 py-1.5 hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:font-medium">Previously open</Link>
    </nav>
    {previous && <p className="text-sm text-muted-foreground">These issues were absent from the latest open-issue refresh. Check GitHub for their current status.</p>}
    <p className="text-sm text-muted-foreground">Difficulty estimates use labels and description structure. They are uncalibrated, low-confidence signals—not a guarantee that an issue is easy. Higher difficulty means more effort; higher clarity means more structured detail.</p>
    {repo?.issuesRefreshedAt ? <p className="text-xs text-muted-foreground">Last successful refresh: {repo.issuesRefreshedAt.toISOString()} · Ordered by estimated difficulty.</p>
      : <p className="text-sm text-muted-foreground">Issues haven&apos;t been fetched yet. Refresh to load them from GitHub. Code ingestion is not required.</p>}
    {repo?.issuesRefreshedAt && !rows.length && <p className="text-sm text-muted-foreground">
      {previous ? "No previously open issues are retained." : "No open issues were returned by the last refresh."}
    </p>}
    {reviews.length > MAX_REVIEWS && <p className="text-xs">Showing at most 1,000 saved PR associations for this page.</p>}
    {rows.length > 0 && !profile && <Link href="/profile" prefetch={false} className="inline-block text-sm underline underline-offset-2">Set up your profile for fit estimates</Link>}
    <div className="space-y-3">
      {rows.map((issue) => <article key={issue.id} className="rounded-lg border p-4 space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <Link href={`${repoHref({ owner, name })}/issues/${issue.number}`} prefetch={false}
            className="break-words font-medium hover:underline">#{issue.number} {issue.title}</Link>
          <a href={`https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${issue.number}`} target="_blank"
            rel="noopener noreferrer" className="text-xs text-muted-foreground hover:underline">GitHub</a>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span>Difficulty estimate: {issue.difficultyScore}/100</span>
          <span>Clarity signals: {issue.clarityScore}/100</span>
          {profile && <FitBadge score={scoreFit(profile, issue.difficultyScore, language)} />}
          {issue.labels.slice(0, 10).map((label, index) => <span key={`${label}-${index}`} className="rounded bg-secondary px-2 py-0.5">{label}</span>)}
          {issue.labels.length > 10 && <span>+{issue.labels.length - 10} labels</span>}
        </div>
        {issue.body && <p className="text-sm text-muted-foreground whitespace-pre-wrap break-words">{issue.body.slice(0, 300)}{issue.body.length > 300 ? "…" : ""}</p>}
        {reviewsByIssue.get(issue.id)?.map(review =>
          <IssueReview key={review.id} repoId={issue.repoId} review={review} />)}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Why these signals?</summary>
          <ul className="mt-2 list-disc pl-5 space-y-1">{[...issue.signals.difficultyReasons, ...issue.signals.clarityReasons].map((reason, index) => <li key={index}>{reason}</li>)}</ul>
          <p className="mt-2">File references are text mentions, not verified affected files. No LLM or past-PR analysis was used. Scoring: {issue.signals.version}.</p>
        </details>
      </article>)}
    </div>
    {pageCount > 1 && <nav aria-label="Issue pages" className="flex flex-wrap items-center gap-3 text-sm">
      {page > 1 && <Link href={issuePageHref(previous, page - 1)} prefetch={false} className="underline">Previous page</Link>}
      <span className="text-muted-foreground">Page {page} of {pageCount}</span>
      {page < pageCount && <Link href={issuePageHref(previous, page + 1)} prefetch={false} className="underline">Next page</Link>}
    </nav>}
  </section>;
}

function IssueReview({ repoId, review }: {
  repoId: number;
  review: Awaited<ReturnType<typeof loadIssuePage>>["reviews"][number];
}) {
  const { id, issueId, fingerprint, reviewedAt, note, report, currentFingerprint } = review;
  const target = { repoId, id, issueId, fingerprint, reviewedAt, note };
  async function changeReview(change: ReviewChange) {
    "use server";
    const error = await editPRReview(target, change);
    if (!error) refresh();
    return error;
  }

  return <details className="text-sm border rounded p-3">
    <summary className="cursor-pointer">Reviewed PR #{report.number}: {report.title} · {report.merged ? "Merged" : report.state === "open" ? "Open, unmerged" : "Closed, unmerged"}</summary>
    <div className="mt-2 space-y-2">
      <p>Manually confirmed association · {reviewedAt.toISOString()}</p>
      <p className="whitespace-pre-wrap break-words">{note}</p>
      {fingerprint !== currentFingerprint && <p className="text-destructive">PR evidence has changed since this snapshot was confirmed.</p>}
      <a className="underline" href={report.url} target="_blank" rel="noopener noreferrer">View PR on GitHub</a>
      <p className="text-xs break-all">Reviewed head: {report.headSha} · base: {report.baseSha}</p>
      <p>{report.changedFileCount} changed files{report.changedFileCount > 20 && " (first 20 shown)"}</p>
      <ul className="list-disc pl-5 break-words">{report.files.slice(0, 20).map(file => <li key={file.path}>{file.path}{file.previousPath ? ` (from ${file.previousPath})` : ""} · {file.status} · +{file.additions}/−{file.deletions}</li>)}</ul>
      <ReviewControls note={note} changeReviewAction={changeReview} />
    </div>
  </details>;
}
