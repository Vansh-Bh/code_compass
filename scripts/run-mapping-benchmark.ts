import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { github } from "../lib/mcp/github-client";
import { parseGoldenDataset, type GoldenCase } from "./golden-dataset";
import { loadReviewedCase, reviewedIssueCases, type PinnedIssueCase } from "./issue-difficulty-cases";

function testDatabase() {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error("Set TEST_DATABASE_URL to a disposable PostgreSQL database ending in _test");
  const target = new URL(testUrl);
  const database = (url: URL) => decodeURIComponent(url.pathname);
  const host = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? "loopback" : url.hostname;
  if (!database(target).endsWith("_test")) throw new Error("Test database name must end in _test");
  if (process.env.DATABASE_URL) {
    const app = new URL(process.env.DATABASE_URL);
    if (host(app) === host(target) && (app.port || "5432") === (target.port || "5432") && database(app) === database(target)) {
      throw new Error("TEST_DATABASE_URL must not target the application database");
    }
  }
  return testUrl;
}

export async function runMappingBenchmark(args: string[], defaultDataset?: URL) {
  const usage = defaultDataset
    ? "Usage: npm run --silent eval -- [--k 1–50] [--dataset FILE] [--history-root DIR] [--explain]"
    : "Usage: npm run --silent issues:map-evaluate -- [--history-root DIR]";
  const { values } = parseArgs({ args, options: {
    help: { type: "boolean", short: "h" }, "history-root": { type: "string" },
    k: { type: "string" }, dataset: { type: "string" }, explain: { type: "boolean" },
  } });
  if (values.help) { console.log(usage); return; }
  const rawK = values.k ?? "5";
  const k = Number(rawK);
  if (!/^[1-9]\d?$/.test(rawK) || k > 50 || values["history-root"] === "" || values.dataset === ""
    || (!defaultDataset && (values.k !== undefined || values.dataset !== undefined || values.explain))) throw new Error(usage);
  const historyRoot = values["history-root"];
  const datasetText = defaultDataset ? await readFile(values.dataset ?? defaultDataset, "utf8") : undefined;
  const golden = datasetText === undefined ? undefined : parseGoldenDataset(JSON.parse(datasetText));
  config({ path: ".env.local", quiet: true });
  process.env.DATABASE_URL = testDatabase();
  process.env.EMBED_ON_INGEST = "false";
  if (values.explain && historyRoot) process.env.GENERATION_HISTORY_ROOT = historyRoot;

  const { db } = await import("../lib/db/client");
  const { issues, jobs, repos } = await import("../lib/db/schema");
  const { rankFiles } = await import("../lib/mapping/rank-files");
  const { evaluateMapping, meanRanking } = await import("../lib/mapping/evaluate");
  const { runIngestion } = await import("../lib/ingest/pipeline");
  const { scoreDifficulty } = await import("../lib/scoring/difficulty");
  const explanationService = values.explain ? await import("../lib/explain/explanation") : undefined;
  const generation = values.explain ? (await import("../lib/explain/generate")).generationConfig() : undefined;
  const originalLog = console.log;
  console.log = (...messages: unknown[]) => console.error(...messages);
  try {
    async function evaluateCase(example: PinnedIssueCase | GoldenCase) {
      const { owner, name, issue, labels, issueUrl, evidence } = await loadReviewedCase(example);
      const reviewed = "expectedFiles" in example ? example : undefined;
      // A conflict leaves an existing repository untouched.
      const [repo] = await db.insert(repos).values({ owner, name, defaultBranch: evidence.baseSha })
        .onConflictDoNothing().returning({ id: repos.id });
      if (!repo) throw new Error(`Use a disposable database without an existing ${example.repository} row`);
      try {
        const [job] = await db.insert(jobs).values({ repoId: repo.id }).returning({ id: jobs.id });
        if (!await runIngestion(job.id)) throw new Error(`Could not ingest pre-fix snapshot for ${issueUrl}`);
        const ranking = await rankFiles(repo.id, issue, { limit: k, expectedRevision: evidence.baseSha });
        const evaluation = await evaluateMapping(ranking, evidence, k, reviewed?.expectedFiles);
        const historical = historyRoot ? await rankFiles(repo.id, issue, {
          limit: k, expectedRevision: evidence.baseSha, checkout: path.join(historyRoot, owner, name),
        }) : null;

        async function evaluateExplanation(reference: GoldenCase, service: typeof import("../lib/explain/explanation")) {
          const [seed] = await db.insert(issues).values({
            repoId: repo.id, number: issue.number, title: issue.title, body: issue.body, labels,
            state: "not_open", fetchedAt: new Date(), ...scoreDifficulty(issue),
          }).returning({ id: issues.id });
          try {
            const generated = await service.explainIssue(seed.id);
            const cited = new Set(generated.claims.flatMap(claim => claim.citations));
            const source = generated.evidence.filter(item => item.kind === "source");
            const present = new Set(source.map(item => item.path));
            const referenced = new Set(source.filter(item => cited.has(item.id)).map(item => item.path));
            const coverage = (paths: Set<string>) => reference.expectedFiles.filter(file => paths.has(file)).length / reference.expectedFiles.length;
            return { status: generated.claims.length ? "answered" as const : "abstained" as const,
              sourceRecall: coverage(present), citedSourceRecall: coverage(referenced), ...generated };
          } catch (error) {
            return { status: "error" as const, error: error instanceof Error ? error.message : "Explanation failed" };
          }
        }
        return { issue: issueUrl, pullRequest: evidence.url, baseSha: evidence.baseSha, ...evaluation,
          files: ranking.files, retrievalBaseline: ranking.retrievalBaseline,
          history: historical ? {
            files: historical.files, metrics: (await evaluateMapping(historical, evidence, k, reviewed?.expectedFiles)).metrics?.ranked ?? null,
          } : null,
          ...(reviewed ? { review: reviewed.review, weights: ranking.weights } : {}),
          explanation: reviewed && explanationService ? await evaluateExplanation(reviewed, explanationService) : undefined,
        };
      } finally {
        await db.delete(repos).where(eq(repos.id, repo.id));
      }
    }

    const cases: Awaited<ReturnType<typeof evaluateCase>>[] = [];
    for (const example of golden ?? reviewedIssueCases) cases.push(await evaluateCase(example));
    const mean = (variant: "ranked" | "retrievalOnly" | "history") => meanRanking(cases.flatMap(example => {
      const row = variant === "history" ? example.history?.metrics : example.metrics?.[variant];
      return row ? [row] : [];
    }));
    const explanations = cases.flatMap(example => example.explanation ? [example.explanation] : []);
    const completed = explanations.filter(example => example.status !== "error");
    process.stdout.write(JSON.stringify({
      ...(datasetText === undefined ? {} : {
        datasetSha256: createHash("sha256").update(datasetText).digest("hex"),
        casesWithRankedHit: cases.filter(example => (example.metrics?.ranked.recall ?? 0) > 0).length,
      }),
      k, ranked: mean("ranked"), retrievalOnly: mean("retrievalOnly"), withHistory: mean("history"),
      ...(generation ? { explanations: {
        model: generation.model,
        answered: completed.filter(example => example.status === "answered").length,
        abstained: completed.filter(example => example.status === "abstained").length,
        errors: explanations.length - completed.length,
        meanSourceRecall: completed.length ? completed.reduce((sum, example) => sum + example.sourceRecall, 0) / completed.length : null,
        meanCitedSourceRecall: completed.length ? completed.reduce((sum, example) => sum + example.citedSourceRecall, 0) / completed.length : null,
      } } : {}),
      cases,
    }, null, 2) + "\n");
  } finally {
    console.log = originalLog;
    try { await github.close(); }
    finally { await db.$client.end(); }
  }
}
