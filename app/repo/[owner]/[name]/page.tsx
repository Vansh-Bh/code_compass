import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repos, repoFiles, jobs, symbols, discoveredRepos } from "@/lib/db/schema";
import { IngestButton } from "./IngestButton";
import { IssuesSection } from "./IssuesSection";
import { JobPoller } from "./JobPoller";
import { eq, and } from "drizzle-orm";
import Link from "next/link";
import { positiveId, repoHref } from "@/lib/understanding/links";
import { findRepository } from "@/lib/understanding/repository";

type RepoQuery = { issues?: string | string[]; issuePage?: string | string[]; symbol?: string; symbolPage?: string };
const symbolPageSize = 50;

export default async function RepoPage({
  params,
  searchParams,
}: {
  params: Promise<{ owner: string; name: string }>;
  searchParams: Promise<RepoQuery>;
}) {
  const [{ owner, name }, query] = await Promise.all([params, searchParams]);
  const cleanOwner = owner.trim();
  const cleanName = name.trim();

  const repo = await findRepository(cleanOwner, cleanName);

  const [latestJob] = repo && ["pending", "processing"].includes(repo.status)
    ? await db.select({ id: jobs.id }).from(jobs)
      .where(and(eq(jobs.repoId, repo.id), eq(jobs.type, "ingest")))
      .orderBy(sql`${jobs.id} desc`).limit(1)
    : [];

  return (
    <main className="max-w-4xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-bold mb-1">
        {cleanOwner}/{cleanName}
      </h1>

      {!repo || (repo.status === "pending" && !latestJob) ? (
        <div className="mt-8 space-y-4">
          <p className="text-muted-foreground">
            This repository hasn&apos;t been ingested yet. Trigger ingestion to
            download it, classify its files, and build up the dataset.
          </p>
          <IngestButton owner={cleanOwner} name={cleanName} />
        </div>
      ) : repo.status === "ready" ? (
        <ReadyView repoId={repo.id} repo={repo} query={query} />
      ) : repo.status === "failed" ? (
        <div className="mt-8">
          <Badge status="failed" />
          <p className="mt-3 text-sm text-destructive">
            Ingestion failed. Try triggering it again.
          </p>
          <div className="mt-4">
            <IngestButton owner={cleanOwner} name={cleanName} />
          </div>
        </div>
      ) : (
        <div className="mt-8">
          <Badge status={repo.status} />
          <div className="mt-4">
            {latestJob && <JobPoller jobId={latestJob.id} />}
          </div>
        </div>
      )}
      <IssuesSection repo={repo} owner={cleanOwner} name={cleanName} query={query} />
    </main>
  );
}

function Badge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    pending: "bg-muted text-muted-foreground",
    processing: "bg-blue-500/15 text-blue-500",
    ready: "bg-green-500/15 text-green-600",
    failed: "bg-red-500/15 text-red-500",
  };
  return (
    <span
      className={`inline-block rounded-full px-3 py-1 text-xs font-medium ${colors[status] ?? "bg-muted text-muted-foreground"}`}
    >
      {status}
    </span>
  );
}

async function ReadyView({ repoId, repo, query }: { repoId: number; repo: typeof repos.$inferSelect; query: RepoQuery }) {
  const search = typeof query.symbol === "string" ? query.symbol.replaceAll("\0", "").trim().slice(0, 120) : "";
  const page = typeof query.symbolPage === "string" ? positiveId(query.symbolPage) ?? 1 : 1;
  const href = repoHref(repo);
  const symbolPage = (pageNumber: number) => {
    const params = new URLSearchParams({ symbolPage: String(pageNumber) });
    if (search) params.set("symbol", search);
    if (typeof query.issues === "string") params.set("issues", query.issues);
    if (typeof query.issuePage === "string") params.set("issuePage", query.issuePage);
    return `${href}?${params}#symbols`;
  };
  const [counts, total, symbolCounts, symbolRows, discovered] = await Promise.all([
    db
      .select({
        classification: repoFiles.classification,
        count: sql<number>`count(*)`.as("count"),
        bytes: sql<number>`coalesce(sum(${repoFiles.size}), 0)`.as("bytes"),
      })
      .from(repoFiles)
      .where(sql`${repoFiles.repoId} = ${repoId}`)
      .groupBy(repoFiles.classification)
      .orderBy(sql`count(*) desc`),
    db
      .select({ n: sql<number>`count(*)`.as("n") })
      .from(repoFiles)
      .where(sql`${repoFiles.repoId} = ${repoId}`),
    db
      .select({
        type: symbols.type,
        count: sql<number>`count(*)`.as("count"),
      })
      .from(symbols)
      .where(sql`${symbols.repoId} = ${repoId}`)
      .groupBy(symbols.type)
      .orderBy(sql`count(*) desc`),
    db
      .select({
        id: symbols.id,
        name: symbols.name,
        type: symbols.type,
        lineStart: symbols.lineStart,
        lineEnd: symbols.lineEnd,
        language: symbols.language,
        path: repoFiles.path,
      })
      .from(symbols)
      .innerJoin(repoFiles, sql`${symbols.fileId} = ${repoFiles.id}`)
      .where(and(eq(symbols.repoId, repoId), search ? sql`(strpos(lower(${symbols.name}), lower(${search})) > 0
        OR strpos(lower(${repoFiles.path}), lower(${search})) > 0)` : undefined))
      .orderBy(symbols.name, symbols.id)
      .limit(symbolPageSize + 1)
      .offset((page - 1) * symbolPageSize),
    db
      .select()
      .from(discoveredRepos)
      .where(
        and(
          eq(discoveredRepos.owner, repo.owner),
          eq(discoveredRepos.name, repo.name)
        )
      )
      .limit(1),
  ]);

  const totalFiles = total[0]?.n ?? 0;
  const totalBytes = counts.reduce((sum, c) => sum + (Number(c.bytes) || 0), 0);
  const totalSymbols = symbolCounts.reduce((sum, c) => sum + Number(c.count), 0);
  const d = discovered[0];

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Badge status="ready" />
        <span className="text-sm text-muted-foreground">⭐ {repo.stars.toLocaleString()}</span>
        {repo.license && (
          <span className="text-sm text-muted-foreground">{repo.license}</span>
        )}
        {d && d.goodFirstIssueCount > 0 && (
          <span className="text-xs rounded-full bg-green-500/10 text-green-600 px-2 py-0.5">
            🚨 {d.goodFirstIssueCount.toLocaleString()} good first {d.goodFirstIssueCount === 1 ? "issue" : "issues"}
          </span>
        )}
        {d?.hasContributing && (
          <span className="text-xs rounded-full bg-secondary text-secondary-foreground px-2 py-0.5">
            📖 contributing guide
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <IngestButton
          owner={repo.owner}
          name={repo.name}
          force
          label="Re-ingest"
        />
        <Link href={`${href}/chat`} className="rounded-lg border bg-card px-3 py-1.5 text-sm font-medium hover:bg-muted">Ask about the code</Link>
        <a href="#symbols" className="text-sm underline underline-offset-2">Browse symbols</a>
        <a href="#issues" className="text-sm underline underline-offset-2">Browse issues</a>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Stat label="Source files" value={countFor(counts, "source")} />
        <Stat label="Test files" value={countFor(counts, "test")} />
        <Stat label="Doc files" value={countFor(counts, "doc")} />
        <Stat label="Config files" value={countFor(counts, "config")} />
      </div>

      <div className="rounded-xl border bg-card p-5">
        <h2 className="font-semibold mb-2">Breakdown</h2>
        <table className="w-full text-sm">
          <tbody>
            {counts.map((c) => (
              <tr key={c.classification} className="border-b border-muted last:border-0">
                <td className="py-2 capitalize text-muted-foreground">
                  {c.classification}
                </td>
                <td className="py-2 text-right">{Number(c.count)}</td>
                <td className="py-2 text-right font-mono text-xs text-muted-foreground">
                  {formatBytes(Number(c.bytes) || 0)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-between mt-3 pt-3 border-t border-muted text-sm">
          <span className="text-muted-foreground">Total</span>
          <span>
            {totalFiles.toLocaleString()} files · {formatBytes(totalBytes)}
          </span>
        </div>
      </div>

      <div id="symbols" className="scroll-mt-4 rounded-xl border bg-card p-5">
        <h2 className="font-semibold mb-2">Symbols</h2>
        {totalSymbols === 0 && (
          <p className="text-sm text-muted-foreground">
            No symbols — only .ts/.tsx/.js/.jsx files are parsed.
          </p>
        )}
        {totalSymbols > 0 && (
          <>
            <form action={`${href}#symbols`} className="mb-4 flex flex-wrap gap-2">
              <label htmlFor="symbol-search" className="sr-only">Search symbols or files</label>
              <input id="symbol-search" name="symbol" defaultValue={search} maxLength={120}
                placeholder="Search names or paths" className="rounded-md border bg-background px-3 py-1.5 text-sm" />
              {typeof query.issues === "string" && <input type="hidden" name="issues" value={query.issues} />}
              {typeof query.issuePage === "string" && <input type="hidden" name="issuePage" value={query.issuePage} />}
              <button type="submit" className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">Search</button>
            </form>
            <div className="flex flex-wrap gap-3 mb-4">
              {symbolCounts.map((c) => (
                <span
                  key={c.type}
                  className="text-xs rounded-md bg-secondary px-2 py-1"
                >
                  {c.type}: {Number(c.count)}
                </span>
              ))}
              <span className="text-xs text-muted-foreground px-2 py-1">
                {totalSymbols.toLocaleString()} total
              </span>
            </div>
            <div className="max-h-96 overflow-y-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-muted text-left text-muted-foreground">
                    <th className="py-1 font-medium">Name</th>
                    <th className="py-1 font-medium">Type</th>
                    <th className="py-1 font-medium">File</th>
                    <th className="py-1 font-medium text-right">Lines</th>
                  </tr>
                </thead>
                <tbody>
                  {symbolRows.slice(0, symbolPageSize).map((s) => (
                    <tr key={s.id} className="border-b border-muted last:border-0">
                      <td className="py-1 font-mono text-xs">
                        <Link href={`${href}/symbol/${s.id}`} prefetch={false} className="hover:underline">{s.name}</Link>
                      </td>
                      <td className="py-1">
                        <span className="text-xs rounded-md bg-secondary px-1.5 py-0.5">
                          {s.type}
                        </span>
                      </td>
                      <td className="py-1 text-xs text-muted-foreground truncate max-w-[200px]">
                        {s.path}
                      </td>
                      <td className="py-1 text-xs text-right font-mono text-muted-foreground">
                        L{s.lineStart}–{s.lineEnd}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {symbolRows.length === 0 && <p className="py-2 text-sm text-muted-foreground">No matching symbols on this page.</p>}
            {(page > 1 || symbolRows.length > symbolPageSize) && <nav aria-label="Symbol pages" className="mt-3 flex gap-3 text-sm">
              {page > 1 && <Link href={symbolPage(page - 1)} className="underline">Previous</Link>}
              <span className="text-muted-foreground">Page {page}</span>
              {symbolRows.length > symbolPageSize && <Link href={symbolPage(page + 1)} className="underline">Next</Link>}
            </nav>}
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-2xl font-bold">{value.toLocaleString()}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function countFor(
  rows: { classification: string; count: number }[],
  target: string
) {
  return Number(rows.find((r) => r.classification === target)?.count ?? 0);
}

function formatBytes(bytes: number) {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}
