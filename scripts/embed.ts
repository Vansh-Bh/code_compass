import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { db } = await import("../lib/db/client");
try {
  const { indexEmbeddings } = await import("../lib/embeddings/index");
  console.log(JSON.stringify(await indexEmbeddings(Number(process.argv[2]), undefined, (stats) => console.log(stats)), null, 2));
} catch (error) { console.error(error instanceof Error ? error.message : "Embedding failed"); process.exitCode = 1; }
finally { await db.$client.end(); }
