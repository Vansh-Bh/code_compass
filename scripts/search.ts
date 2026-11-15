import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { db } = await import("../lib/db/client");
const { searchKeywords } = await import("../lib/retrieval/search");
try {
  const repoId = Number(process.argv[2]);
  const query = process.argv.slice(3).join(" ");
  if (!query) throw new Error('Usage: npm run search -- <repoId> "search terms"');
  console.log(JSON.stringify(await searchKeywords(query, repoId), null, 2));
} finally { await db.$client.end(); }
