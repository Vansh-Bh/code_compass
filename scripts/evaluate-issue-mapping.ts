import { config } from "dotenv";
import { eq } from "drizzle-orm";
import path from "node:path";
import { github } from "../lib/mcp/github-client";
import { loadReviewedCase, reviewedIssueCases } from "./issue-difficulty-cases";

config({ path: ".env.local", quiet: true });
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("Set TEST_DATABASE_URL to a disposable PostgreSQL database ending in _test");
const target = new URL(testUrl);
if (!decodeURIComponent(target.pathname).endsWith("_test")) throw new Error("Test database name must end in _test");
if (process.env.DATABASE_URL) {
  const app = new URL(process.env.DATABASE_URL);
  if (app.hostname === target.hostname && (app.port || "5432") === (target.port || "5432")
    && decodeURIComponent(app.pathname) === decodeURIComponent(target.pathname)) {
    throw new Error("TEST_DATABASE_URL must not target the application database");
  }
}
process.env.DATABASE_URL = testUrl;

const { db } = await import("../lib/db/client");
const { jobs, repos } = await import("../lib/db/schema");
const { rankFiles } = await import("../lib/mapping/rank-files");
const { evaluateMapping } = await import("../lib/mapping/evaluate");
const { runIngestion } = await import("../lib/ingest/pipeline");
console.log = (...args: unknown[]) => console.error(...args);
try {
  const [flag, historyRoot, ...extra] = process.argv.slice(2);
  if ((flag && (flag !== "--history-root" || !historyRoot)) || extra.length) {
    throw new Error("Usage: npm run --silent issues:map-evaluate -- [--history-root DIR]");
  }
  const k = 5;
  async function evaluateCase(example: typeof reviewedIssueCases[number]) {
    const { owner, name, issue, issueUrl, evidence } = await loadReviewedCase(example);
    // A conflict leaves an existing repository untouched.
    const [repo] = await db.insert(repos).values({ owner, name, defaultBranch: evidence.baseSha })
      .onConflictDoNothing().returning({ id: repos.id });
    if (!repo) throw new Error(`Use a disposable database without an existing ${example.repository} row`);
    try {
      const [job] = await db.insert(jobs).values({ repoId: repo.id }).returning({ id: jobs.id });
      if (!await runIngestion(job.id)) throw new Error(`Could not ingest pre-fix snapshot for ${issueUrl}`);
      const ranking = await rankFiles(repo.id, issue, { limit: k, expectedRevision: evidence.baseSha });
      const evaluation = await evaluateMapping(ranking, evidence, k);
      const historical = historyRoot ? await rankFiles(repo.id, issue, {
        limit: k, expectedRevision: evidence.baseSha, checkout: path.join(historyRoot, owner, name),
      }) : null;
      return { issue: issueUrl, pullRequest: evidence.url, baseSha: evidence.baseSha, ...evaluation,
        files: ranking.files, retrievalBaseline: ranking.retrievalBaseline,
        history: historical ? {
          files: historical.files, metrics: (await evaluateMapping(historical, evidence, k)).metrics?.ranked ?? null,
        } : null,
      };
    } finally {
      await db.delete(repos).where(eq(repos.id, repo.id));
    }
  }
  const cases: Awaited<ReturnType<typeof evaluateCase>>[] = [];
  for (const example of reviewedIssueCases) cases.push(await evaluateCase(example));
  const mean = (variant: "ranked" | "retrievalOnly" | "history") => {
    const metrics = cases.flatMap(example => {
      const row = variant === "history" ? example.history?.metrics : example.metrics?.[variant];
      return row ? [row] : [];
    });
    if (!metrics.length) return null;
    return {
      recall: metrics.reduce((sum, row) => sum + row.recall, 0) / metrics.length,
      meanReciprocalRank: metrics.reduce((sum, row) => sum + row.reciprocalRank, 0) / metrics.length,
      precision: metrics.reduce((sum, row) => sum + row.precision, 0) / metrics.length,
    };
  };
  process.stdout.write(JSON.stringify({
    k, ranked: mean("ranked"), retrievalOnly: mean("retrievalOnly"), withHistory: mean("history"), cases,
  }, null, 2) + "\n");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Mapping evaluation failed");
  process.exitCode = 1;
} finally {
  try { await github.close(); }
  finally { await db.$client.end(); }
}
