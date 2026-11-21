import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { RepoHeader } from "@/components/understanding/RepoHeader";
import { db } from "@/lib/db/client";
import { issues } from "@/lib/db/schema";
import { githubRepo, positiveId } from "@/lib/understanding/links";
import { findRepository } from "@/lib/understanding/repository";
import { IssueExplanation } from "./IssueExplanation";

export default async function IssuePage({ params }: {
  params: Promise<{ owner: string; name: string; number: string }>;
}) {
  const { owner, name, number } = await params;
  const issueNumber = positiveId(number);
  if (!issueNumber) notFound();
  const repo = await findRepository(owner, name);
  if (!repo) notFound();
  const [issue] = await db.select().from(issues).where(and(eq(issues.repoId, repo.id), eq(issues.number, issueNumber)));
  if (!issue) notFound();
  return <main className="mx-auto w-full max-w-6xl space-y-7 px-4 py-10 sm:px-6">
    <RepoHeader repo={repo} title={`#${issue.number} ${issue.title}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-md bg-secondary px-2 py-1">{issue.state === "open" ? "Open" : "Previously open"}</span>
        {issue.labels.slice(0, 10).map((label, index) => <span key={index} className="rounded-md border px-2 py-1">{label}</span>)}
        <a href={`${githubRepo(repo)}/issues/${issue.number}`} target="_blank" rel="noreferrer"
          className="ml-1 underline underline-offset-2">View on GitHub</a>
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
