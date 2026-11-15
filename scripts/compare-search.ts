import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { db } = await import("../lib/db/client");
try {
  const { searchKeywords } = await import("../lib/retrieval/search");
  const { searchSimilar } = await import("../lib/embeddings/search");
  const repoId = Number(process.argv[2]), query = process.argv.slice(3).join(" ");
  if (!query) throw new Error('Usage: npm run search:compare -- <repoId> "query"');
  const keyword = await searchKeywords(query, repoId);
  const semantic = await searchSimilar(query, repoId);
  console.log(JSON.stringify({ query, keyword, semantic, overlapAt10: semantic.filter((row) => keyword.some((k) => k.id === row.id)).length }, null, 2));
} catch (error) { console.error(error instanceof Error ? error.message : "Search failed"); process.exitCode = 1; }
finally { await db.$client.end(); }
