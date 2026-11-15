/** Queue re-ingestion through the same deduplication path as the API.
 * Run npm run worker separately to process it.
 * node --import ./scripts/node-register.mjs scripts/reingest.ts <owner/name>
 */
import { config } from "dotenv";
import { resolve } from "node:path";

config({ path: resolve(process.cwd(), ".env.local") });

const { db } = await import("../lib/db/client");
const { enqueueIngestion } = await import("../lib/ingest/queue");
const [owner, name] = (process.argv[2] ?? "").split("/");
try {
  if (!owner || !name) throw new Error("usage: npm run worker separately; reingest.ts <owner/name>");
  const result = await enqueueIngestion(owner.toLowerCase(), name.toLowerCase(), true);
  console.log(`Queued job ${result.job?.id} for ${owner}/${name}; run npm run worker`);
} finally { await db.$client.end(); }
