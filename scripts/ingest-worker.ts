import { config } from "dotenv";
import { setTimeout } from "node:timers/promises";
config({ path: ".env.local" });
const { db } = await import("../lib/db/client");
const { jobs } = await import("../lib/db/schema");
const { and, eq, inArray } = await import("drizzle-orm");
const { runIngestion } = await import("../lib/ingest/pipeline");
let stopping = false;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });
try {
  do {
    try {
      const candidates = await db.select({ id: jobs.id }).from(jobs)
        .where(and(eq(jobs.type, "ingest"), inArray(jobs.status, ["pending", "running"]))).orderBy(jobs.id);
      for (const job of candidates) {
        if (stopping) break;
        try {
          const result = await runIngestion(job.id, true);
          if (result && process.env.EMBED_ON_INGEST === "true") {
            const { indexEmbeddings } = await import("../lib/embeddings/index");
            const [saved] = await db.select({ repoId: jobs.repoId }).from(jobs).where(eq(jobs.id, job.id));
            try { console.log("[worker] embeddings", await indexEmbeddings(saved.repoId)); }
            catch (error) { console.error(`[worker] embedding failed; ingestion saved. Retry npm run embed -- ${saved.repoId}`, error); }
          }
        }
        catch (error) { console.error(`[worker] job ${job.id} failed`, error); }
      }
    } catch (error) { console.error("[worker] polling failed", error); }
    if (process.argv.includes("--once")) break;
    if (!stopping) await setTimeout(2000);
  } while (!stopping);
} finally {
  const { github } = await import("../lib/mcp/github-client");
  try { await github.close(); } finally { await db.$client.end(); }
}
