import Link from "next/link";
import { redirect } from "next/navigation";
import { accountHref } from "@/lib/auth/links";
import { currentUser } from "@/lib/auth/session";
import { listContributions } from "@/lib/contributions/contributions";
import { contributionStatuses, contributionStatusLabels } from "@/lib/contributions/types";
import { githubRepo, repoHref } from "@/lib/understanding/links";
import { ContributionEditor } from "./ContributionEditor";

export default async function ContributionsPage() {
  const user = await currentUser();
  if (!user) redirect(accountHref("/contributions"));
  const rows = await listContributions(user.id);
  const groups = Map.groupBy(rows, row => row.status);
  return <main className="mx-auto w-full max-w-4xl space-y-7 px-4 py-10 sm:px-6">
    <header className="space-y-2 border-b pb-5">
      <h1 className="text-3xl font-semibold tracking-tight">Contribution progress</h1>
      {rows.length > 0 && <nav aria-label="Progress groups" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {contributionStatuses.filter(status => groups.has(status)).map(status => <a key={status} href={`#${status}`} className="underline underline-offset-2">
          {contributionStatusLabels[status]} ({groups.get(status)!.length})
        </a>)}
      </nav>}
    </header>
    {rows.length === 0 && <div className="space-y-2 rounded-xl border bg-card p-5 text-sm">
      <p>No tracked issues yet. Open an issue and select <strong>Track this issue</strong> to get started.</p>
      <Link href="/discover" className="inline-block underline underline-offset-2">Browse repositories</Link>
    </div>}
    {contributionStatuses.map(status => {
      const entries = groups.get(status);
      if (!entries) return null;
      return <section key={status} id={status} className="scroll-mt-4 space-y-3" aria-labelledby={`status-${status}`}>
        <h2 id={`status-${status}`} className="text-lg font-semibold">{contributionStatusLabels[status]}</h2>
        {entries.map(row => <article key={row.id} className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
          <header className="space-y-1">
            <p className="break-words text-xs text-muted-foreground">{row.owner}/{row.name} · Difficulty {row.difficulty}/100</p>
            <h3 className="break-words text-base font-medium">
              {row.cachedIssueId ? <Link className="hover:underline" href={`${repoHref(row)}/issues/${row.issueNumber}`}>#{row.issueNumber} {row.title}</Link>
                : <a className="hover:underline" href={`${githubRepo(row)}/issues/${row.issueNumber}`} target="_blank" rel="noreferrer">#{row.issueNumber} {row.title}</a>}
            </h3>
          </header>
          <ContributionEditor key={row.version} id={row.id} version={row.version} status={row.status} notes={row.notes} />
        </article>)}
      </section>;
    })}
  </main>;
}
