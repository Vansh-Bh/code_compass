import { and, eq, gt, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { db } from "@/lib/db/client";
import { chunks, chunkEmbeddings, repos } from "@/lib/db/schema";
import { embeddingConfig, embeddingProfile, embedTexts, type EmbeddingConfig } from "./provider";

export async function indexEmbeddings(repoId: number, config: EmbeddingConfig = embeddingConfig(), onProgress: (stats: { indexed: number; tokens: number }) => void = () => {}) {
  if (!Number.isSafeInteger(repoId) || repoId <= 0) throw new RangeError("repoId must be positive");
  const profile = embeddingProfile(config);
  const client = await db.$client.connect();
  // Reads and writes must use the session that owns the advisory lock. A
  // replacement pool connection must never write after that lock is lost.
  const session = drizzle(client);
  let connectionError: Error | undefined;
  const onError = (error: Error) => { connectionError ??= error; };
  client.on("error", onError);
  let pinging = false;
  const heartbeat = setInterval(() => {
    if (pinging || connectionError) return;
    pinging = true;
    client.query("SELECT 1").catch(onError).finally(() => { pinging = false; });
  }, 15000);
  heartbeat.unref();
  const assertConnected = () => {
    if (connectionError) throw connectionError;
  };
  let locked = false;
  try {
    const result = await client.query("SELECT pg_try_advisory_lock(73421, $1) AS locked", [repoId]);
    locked = result.rows[0].locked;
    if (!locked) throw new Error("Repository is busy ingesting or embedding; retry when it finishes");
    const [repo] = await session.select().from(repos).where(eq(repos.id, repoId));
    if (!repo?.analyzedRevision) throw new Error("Repository has no retained snapshot; ingest it first");
    let cursor = 0, indexed = 0, tokens = 0;
    while (true) {
      const pending = await session.select({ id: chunks.id, content: chunks.content }).from(chunks)
        .leftJoin(chunkEmbeddings, and(eq(chunkEmbeddings.chunkId, chunks.id), eq(chunkEmbeddings.profile, profile)))
        .where(and(eq(chunks.repoId, repoId), gt(chunks.id, cursor), sql`${chunkEmbeddings.chunkId} IS NULL`))
        .orderBy(chunks.id).limit(16);
      if (!pending.length) break;
      assertConnected();
      const response = await embedTexts(pending.map((row) => row.content), config);
      assertConnected();
      await session.insert(chunkEmbeddings).values(pending.map((row, i) => ({
        chunkId: row.id, profile, dimensions: config.dimensions, embedding: response.vectors[i],
      })));
      cursor = pending[pending.length - 1].id;
      indexed += pending.length; tokens += response.tokens;
      onProgress({ indexed, tokens });
    }
    return { repoId, profile, revision: repo.analyzedRevision, indexed, tokens };
  } catch (error) {
    if (connectionError) throw new Error(`Database connection lost while embedding. Saved batches are preserved; resume with npm run embed -- ${repoId}`);
    throw error;
  } finally {
    clearInterval(heartbeat);
    try {
      if (locked && !connectionError) await client.query("SELECT pg_advisory_unlock(73421, $1)", [repoId]);
    } catch (error) { onError(error instanceof Error ? error : new Error("Lock connection closed")); }
    finally {
      client.release(connectionError);
      client.off("error", onError);
    }
  }
}
