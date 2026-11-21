import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import Link from "next/link";
import { FitBadge } from "@/components/understanding/FitBadge";
import { RepoHeader } from "@/components/understanding/RepoHeader";
import { accountHref } from "@/lib/auth/links";
import { currentUser } from "@/lib/auth/session";
import { trackedIssueStatus } from "@/lib/contributions/contributions";
import { contributionStatusLabels } from "@/lib/contributions/types";
import { db } from "@/lib/db/client";
import { issues } from "@/lib/db/schema";
import { loadProfile, repositoryLanguage } from "@/lib/profile/profile";
import { scoreFit } from "@/lib/scoring/fit";
import { githubRepo, positiveId, repoHref } from "@/lib/understanding/links";
import { findRepository } from "@/lib/understanding/repository";
import { IssueExplanation } from "./IssueExplanation";
import { TrackButton } from "./TrackButton";

export default async function IssuePage({ params }: {
  params: Promise<{ owner: string; name: string; number: string }>;
}) {
  const { owner, name, number } = await params;
  const issueNumber = positiveId(number);
  if (!issueNumber) notFound();
  const [repo, user] = await Promise.all([findRepository(owner, name), currentUser()]);
  if (!repo) notFound();
  const [issue] = await db.select().from(issues).where(and(eq(issues.repoId, repo.id), eq(issues.number, issueNumber)));
  if (!issue) notFound();
  const [tracked, profile] = user ? await Promise.all([
    trackedIssueStatus(user.id, repo.id, issue.number), loadProfile(user.id),
  ]) : [];
  const fit = profile ? scoreFit(profile, issue.difficultyScore, await repositoryLanguage(repo.owner, repo.name)) : undefined;
  const issuePath = `${repoHref(repo)}/issues/${issue.number}`;
  return <main className="mx-auto w-full max-w-6xl space-y-7 px-4 py-10 sm:px-6">
    <RepoHeader repo={repo} title={`#${issue.number} ${issue.title}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-md bg-secondary px-2 py-1">{issue.state === "open" ? "Open" : "Previously open"}</span>
        {fit !== undefined && <FitBadge score={fit} />}
        {issue.labels.slice(0, 10).map((label, index) => <span key={index} className="rounded-md border px-2 py-1">{label}</span>)}
        <a href={`${githubRepo(repo)}/issues/${issue.number}`} target="_blank" rel="noreferrer"
          className="ml-1 underline underline-offset-2">View on GitHub</a>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {tracked ? <>
          <span className="rounded-md border px-2 py-1">Progress · {contributionStatusLabels[tracked]}</span>
          <Link href={`/contributions#${tracked}`} className="underline underline-offset-2">View progress</Link>
        </> : user ? <TrackButton issueId={issue.id} />
          : <Link href={accountHref(issuePath)} className="underline underline-offset-2">Sign in to track this issue</Link>}
      </div>
    </RepoHeader>
    {issue.body && <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer text-sm font-medium">Issue report</summary>
      <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{issue.body.slice(0, 12000)}
        {issue.body.length > 12000 ? "…" : ""}</p>
    </details>}
    {repo.analyzedRevision
      ? <IssueExplanation key={`${issue.id}:${repo.analyzedRevision}`} issueId={issue.id} repo={{ owner: repo.owner, name: repo.name }} />
      : <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Ingest this repository to generate an explanation and onboarding checklist.</p>}
  </main>;
}
