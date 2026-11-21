import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { ollamaOrigin } from "../ollama-origin";

export interface EmbeddingConfig {
  provider: "ollama";
  endpoint: string;
  model: string;
  dimensions: number;
}

export function embeddingConfig(): EmbeddingConfig {
  const provider = process.env.EMBEDDING_PROVIDER ?? "ollama";
  if (provider !== "ollama") throw new Error("Only local Ollama embeddings are supported; no paid API is configured");
  const dimensions = Number(process.env.EMBEDDING_DIMENSIONS ?? 768);
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 4096) throw new Error("EMBEDDING_DIMENSIONS must be 1–4096");
  const origin = ollamaOrigin(process.env.EMBEDDING_BASE_URL ?? "http://localhost:11434", "EMBEDDING_BASE_URL");
  return {
    provider, dimensions,
    model: process.env.EMBEDDING_MODEL ?? "nomic-embed-text",
    endpoint: `${origin}/api/embed`,
  };
}

/** Endpoint/model/dimension/payload version identify a single comparable space. */
export function embeddingProfile(config: EmbeddingConfig): string {
  return createHash("sha256").update(JSON.stringify([config.provider, config.endpoint, config.model, config.dimensions, "content-v2-nomic-prefix-ctx8192"])).digest("hex");
}

export function validateVectors(value: unknown, count: number, dimensions: number): number[][] {
  if (!Array.isArray(value) || value.length !== count) throw new Error("Embedding response count mismatch");
  for (const vector of value) {
    if (!Array.isArray(vector) || vector.length !== dimensions || !vector.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 3.4e38)
      || !vector.some((n) => n !== 0)) throw new Error("Invalid embedding vector or dimension mismatch");
  }
  return value as number[][];
}

/** Retries only transient failures; never logs input text or credentials. */
export async function embedTexts(input: string[], config = embeddingConfig(), purpose: "document" | "query" = "document",
  signal?: AbortSignal): Promise<{ vectors: number[][]; tokens: number }> {
  if (!input.length || input.length > 16 || input.some((s) => !s.trim() || Buffer.byteLength(s) > 8192)) throw new Error("Embedding batch requires 1–16 nonempty inputs up to 8 KiB each");
  return embedAdaptive(input, config, purpose, 0, signal);
}

class ContextLengthError extends Error {}

type EmbeddingResponse = { vectors: number[][]; tokens: number };

/** Keep normal embeddings unchanged. Only rejected inputs use subdivision,
 * preserving compatibility with batches already saved for this profile. */
async function embedAdaptive(input: string[], config: EmbeddingConfig, purpose: "document" | "query", depth: number,
  signal?: AbortSignal): Promise<EmbeddingResponse> {
  try { return await requestEmbeddings(input, config, purpose, signal); }
  catch (error) {
    if (!(error instanceof ContextLengthError)) throw error;
    if (depth >= 20) throw new Error("Embedding input cannot fit the model context after subdivision");
    if (input.length > 1) {
      const middle = Math.floor(input.length / 2);
      const left = await embedAdaptive(input.slice(0, middle), config, purpose, depth + 1, signal);
      const right = await embedAdaptive(input.slice(middle), config, purpose, depth + 1, signal);
      return { vectors: [...left.vectors, ...right.vectors], tokens: left.tokens + right.tokens };
    }
    // Split at code-point boundaries, so UTF-16 surrogate pairs remain intact.
    const points = Array.from(input[0]);
    if (points.length <= 1) throw new Error("Model context is too small even for one character plus task prefix");
    const middle = Math.floor(points.length / 2);
    const left = await embedAdaptive([points.slice(0, middle).join("")], config, purpose, depth + 1, signal);
    const right = await embedAdaptive([points.slice(middle).join("")], config, purpose, depth + 1, signal);
    // Weighted normalized pooling yields one vector per original evidence chunk.
    const vector = left.vectors[0].map((value, i) =>
      value * (middle / points.length) + right.vectors[0][i] * ((points.length - middle) / points.length));
    const norm = Math.hypot(...vector);
    if (!Number.isFinite(norm) || norm === 0) throw new Error("Cannot combine embedding pieces into a nonzero vector");
    return { vectors: validateVectors([vector.map((value) => value / norm)], 1, config.dimensions), tokens: left.tokens + right.tokens };
  }
}

async function requestEmbeddings(input: string[], config: EmbeddingConfig, purpose: "document" | "query",
  signal?: AbortSignal): Promise<EmbeddingResponse> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    let response: Response;
    try {
      const timeout = AbortSignal.timeout(60000);
      response = await fetch(config.endpoint, {
        method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: config.model, input: config.model.startsWith("nomic-embed-text") ? input.map((text) => `search_${purpose}: ${text}`) : input, dimensions: config.dimensions,
          truncate: false, options: { num_ctx: 8192 } }),
      });
    } catch {
      signal?.throwIfAborted();
      if (attempt >= 2) throw new Error("Cannot reach local Ollama after 3 attempts. Start Ollama and run: ollama pull nomic-embed-text");
      await delay(500 * 2 ** attempt, undefined, { signal }); continue;
    }
    if (!response.ok) {
      if (response.status === 400) {
        const body = await response.json().catch(() => null);
        // Classify the specific failure without logging source text returned by
        // a provider. Unrelated 400 responses must not trigger subdivision.
        if (typeof body?.error === "string" && /input length.*context length|context length.*exceed/i.test(body.error)) {
          throw new ContextLengthError();
        }
      } else { await response.body?.cancel(); }
      if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
        await delay(500 * 2 ** attempt, undefined, { signal }); continue;
      }
      throw new Error(`Embedding provider HTTP ${response.status}; check the local model and input limits`);
    }
    const result = await response.json();
    const vectors: unknown = result.embeddings;
    const tokens = result.prompt_eval_count;
    return { vectors: validateVectors(vectors, input.length, config.dimensions), tokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : 0 };
  }
}
