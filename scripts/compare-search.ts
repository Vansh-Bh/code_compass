import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { db } = await import("../lib/db/client");
try {
  const { searchKeywords } = await import("../lib/retrieval/search");
  const { searchSimilar } = await import("../lib/embeddings/search");
  const { searchArguments } = await import("../lib/retrieval/cli");
  const { repoId, query, options } = searchArguments(process.argv.slice(2));
  const keyword = await searchKeywords(query, repoId, 10, options);
  const semantic = await searchSimilar(query, repoId, 10, undefined, options);
  console.log(JSON.stringify({ query, policy: options, keyword, semantic, overlapAt10: semantic.filter((row) => keyword.some((k) => k.id === row.id)).length }, null, 2));
} catch (error) { console.error(error instanceof Error ? error.message : "Search failed"); process.exitCode = 1; }
finally { await db.$client.end(); }
