import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { issues, type Repo } from "@/lib/db/schema";
import { RefreshIssuesButton } from "./RefreshIssuesButton";

export async function IssuesSection({ repo, owner, name }: { repo?: Repo; owner: string; name: string }) {
  const filter = repo ? and(eq(issues.repoId, repo.id), eq(issues.state, "open")) : undefined;
  const [rows, [total]] = repo ? await Promise.all([
    db.select().from(issues).where(filter).orderBy(issues.difficultyScore, issues.number).limit(100),
    db.select({ n: sql<number>`count(*)::int` }).from(issues).where(filter),
  ]) : [[], [{ n: 0 }]];
  return <section className="mt-8 rounded-xl border bg-card p-5 space-y-4" aria-labelledby="issues-title">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="issues-title" className="font-semibold">Open issues ({total.n})</h2>
      <RefreshIssuesButton repoId={repo?.id} owner={owner} name={name} />
    </div>
    <p className="text-sm text-muted-foreground">Difficulty estimates use labels and description structure. They are uncalibrated, low-confidence signals—not a guarantee that an issue is easy. Higher difficulty means more effort; higher clarity means more structured detail.</p>
    {repo?.issuesRefreshedAt ? <p className="text-xs text-muted-foreground">Last successful refresh: {repo.issuesRefreshedAt.toISOString()} · Showing {rows.length} of {total.n}, ordered by estimated difficulty.</p>
      : <p className="text-sm text-muted-foreground">Issues haven&apos;t been fetched yet. Refresh to load them from GitHub. Code ingestion is not required.</p>}
    {repo?.issuesRefreshedAt && !rows.length && <p className="text-sm text-muted-foreground">No open issues were returned by the last refresh.</p>}
    <div className="space-y-3">
      {rows.map((issue) => <article key={issue.id} className="rounded-lg border p-4 space-y-2">
        <a href={`https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${issue.number}`} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">#{issue.number} {issue.title}</a>
        <div className="flex flex-wrap gap-2 text-xs">
          <span>Difficulty estimate: {issue.difficultyScore}/100</span>
          <span>Clarity signals: {issue.clarityScore}/100</span>
          {issue.labels.slice(0, 10).map((label, index) => <span key={`${label}-${index}`} className="rounded bg-secondary px-2 py-0.5">{label}</span>)}
          {issue.labels.length > 10 && <span>+{issue.labels.length - 10} labels</span>}
        </div>
        {issue.body && <p className="text-sm text-muted-foreground whitespace-pre-wrap break-words">{issue.body.slice(0, 300)}{issue.body.length > 300 ? "…" : ""}</p>}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Why these signals?</summary>
          <ul className="mt-2 list-disc pl-5 space-y-1">{[...issue.signals.difficultyReasons, ...issue.signals.clarityReasons].map((reason, index) => <li key={index}>{reason}</li>)}</ul>
          <p className="mt-2">File references are text mentions, not verified affected files. No LLM or past-PR analysis was used. Scoring: {issue.signals.version}.</p>
        </details>
      </article>)}
    </div>
  </section>;
}
