import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repos, repoFiles, jobs } from "@/lib/db/schema";
import { IngestButton } from "./IngestButton";
import { JobPoller } from "./JobPoller";

export default async function RepoPage({
  params,
}: {
  params: Promise<{ owner: string; name: string }>;
}) {
  const { owner, name } = await params;
  const cleanOwner = owner.trim();
  const cleanName = name.trim();

  const [repo] = await db
    .select()
    .from(repos)
    .where(sql`${repos.owner} = ${cleanOwner} AND ${repos.name} = ${cleanName}`)
    .limit(1);

  return (
    <main className="max-w-4xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-bold mb-1">
        {cleanOwner}/{cleanName}
      </h1>

      {!repo ? (
        <div className="mt-8 space-y-4">
          <p className="text-muted-foreground">
            This repository hasn&apos;t been ingested yet. Trigger ingestion to
            download it, classify its files, and build up the dataset.
          </p>
          <IngestButton owner={cleanOwner} name={cleanName} />
        </div>
      ) : repo.status === "ready" ? (
        <ReadyView repoId={repo.id} repo={repo} />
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
            <LatestJobPoller repoId={repo.id} />
          </div>
        </div>
      )}
    </main>
  );
}

async function LatestJobPoller({ repoId }: { repoId: number }) {
  const [job] = await db
    .select({ id: jobs.id, status: jobs.status })
    .from(jobs)
    .where(sql`${jobs.repoId} = ${repoId}`)
    .orderBy(sql`${jobs.id} desc`)
    .limit(1);

  if (!job) return null;
  return <JobPoller jobId={job.id} />;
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

async function ReadyView({ repoId, repo }: { repoId: number; repo: typeof repos.$inferSelect }) {
  const [counts, total] = await Promise.all([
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
  ]);

  const totalFiles = total[0]?.n ?? 0;
  const totalBytes = counts.reduce((sum, c) => sum + (Number(c.bytes) || 0), 0);

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Badge status="ready" />
        <span className="text-sm text-muted-foreground">⭐ {repo.stars.toLocaleString()}</span>
        {repo.license && (
          <span className="text-sm text-muted-foreground">{repo.license}</span>
        )}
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