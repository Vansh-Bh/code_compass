import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { db } = await import("../lib/db/client");
const { searchKeywords } = await import("../lib/retrieval/search");
try {
  const { searchArguments } = await import("../lib/retrieval/cli");
  const { repoId, query, options } = searchArguments(process.argv.slice(2));
  console.log(JSON.stringify(await searchKeywords(query, repoId, 10, options), null, 2));
} finally { await db.$client.end(); }
