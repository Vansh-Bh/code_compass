import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { explanations, issues, jobs, repos } from "@/lib/db/schema";
import { UnderstandingError } from "@/lib/understanding/error";
import { assembleContext, snapshotChanged } from "./assemble-context";
import { generateClaims, generationConfig, generationVersion } from "./generate";
import type { Claim, Explanation } from "./types";

const pending = new Map<string, Promise<Explanation>>();
const latestSnapshotJob = sql<number | null>`(
  SELECT max(${jobs.id}) FROM ${jobs}
  WHERE ${jobs.repoId} = ${repos.id} AND ${jobs.type} = 'ingest' AND ${jobs.status} = 'done'
)`;
const selection = {
  title: issues.title, body: issues.body, labels: issues.labels, snapshotJob: latestSnapshotJob,
  repo: { id: repos.id, owner: repos.owner, name: repos.name, analyzedRevision: repos.analyzedRevision },
};

type ExplanationInput = Pick<typeof issues.$inferSelect, "title" | "body" | "labels"> & {
  snapshotJob: number | null; repo: Pick<typeof repos.$inferSelect, "id" | "owner" | "name" | "analyzedRevision">;
};

async function historyCheckout(repo: ExplanationInput["repo"]) {
  const root = process.env.GENERATION_HISTORY_ROOT?.trim();
  if (!root || ![repo.owner, repo.name].every(part => /^[\w.-]+$/.test(part) && ![".", ".."].includes(part))) return;
  const checkout = path.resolve(root, repo.owner, repo.name);
  const entry = await stat(checkout).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (entry?.isDirectory()) return checkout;
}

function cacheKey(input: ExplanationInput, config: ReturnType<typeof generationConfig>, checkout?: string) {
  return createHash("sha256").update(JSON.stringify([
    input.repo.analyzedRevision, input.snapshotJob, input.title, input.body, input.labels,
    generationVersion, config.model, config.endpoint, checkout,
  ])).digest("hex");
}

export async function explainIssue(issueId: number): Promise<Explanation> {
  const [input] = await db.select(selection).from(issues).innerJoin(repos, eq(repos.id, issues.repoId))
    .where(eq(issues.id, issueId));
  if (!input) throw new UnderstandingError("Cached issue not found.", 404);
  const revision = input.repo.analyzedRevision;
  if (!revision) throw new UnderstandingError("Ingest this repository to explain this issue.", 409);
  const config = generationConfig();
  const checkout = await historyCheckout(input.repo);
  const key = cacheKey(input, config, checkout);
  const identity = and(eq(explanations.issueId, issueId), eq(explanations.cacheKey, key));
  const cachedFields = { revision: explanations.revision, claims: explanations.content, evidence: explanations.evidence };

  const flightKey = `${issueId}:${key}`;
  const existing = pending.get(flightKey);
  if (existing) return existing;

  const generation = (async () => {
    const [saved] = await db.select(cachedFields).from(explanations).where(identity);
    if (saved) return saved;
    const evidence = await assembleContext(input.repo, { kind: "issue", title: input.title, body: input.body, checkout });
    const claims: Claim[] = [];
    for await (const claim of generateClaims({
      kind: "issue",
      question: JSON.stringify({ title: input.title.slice(0, 600), body: input.body?.slice(0, 3500), labels: input.labels.slice(0, 12) }),
      evidence,
    }, config)) claims.push(claim);
    const result = { revision, claims, evidence };
    return db.transaction(async tx => {
      const [current] = await tx.select(selection).from(issues).innerJoin(repos, eq(repos.id, issues.repoId))
        .where(eq(issues.id, issueId)).for("share", { of: [repos, issues] });
      if (!current || cacheKey(current, config, checkout) !== key) throw snapshotChanged();
      const [inserted] = await tx.insert(explanations).values({ issueId, cacheKey: key, revision, content: claims, evidence })
        .onConflictDoNothing().returning({ id: explanations.id });
      if (inserted) return result;
      const [winner] = await tx.select(cachedFields).from(explanations).where(identity);
      if (!winner) throw snapshotChanged();
      return winner;
    });
  })();
  pending.set(flightKey, generation);
  try {
    return await generation;
  } finally {
    pending.delete(flightKey);
  }
}
