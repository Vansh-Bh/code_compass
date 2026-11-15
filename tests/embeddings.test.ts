import assert from "node:assert/strict";
import { test } from "node:test";
import { embedTexts, embeddingConfig, embeddingProfile, validateVectors, type EmbeddingConfig } from "../lib/embeddings/provider";

const config: EmbeddingConfig = { provider: "ollama", endpoint: "http://localhost:11434/api/embed", model: "fixture", dimensions: 3 };

test("defaults are local, profile changes with the embedding space, and remote endpoints are rejected", () => {
  const old = { ...process.env };
  try {
    delete process.env.EMBEDDING_PROVIDER; delete process.env.EMBEDDING_BASE_URL;
    delete process.env.EMBEDDING_MODEL; delete process.env.EMBEDDING_DIMENSIONS;
    assert.equal(embeddingConfig().provider, "ollama");
    assert.equal(embeddingConfig().endpoint, "http://localhost:11434/api/embed");
    assert.equal(embeddingConfig().dimensions, 768);
    assert.notEqual(embeddingProfile(config), embeddingProfile({ ...config, model: "other" }));
    assert.notEqual(embeddingProfile(config), embeddingProfile({ ...config, dimensions: 2 }));
    assert.notEqual(embeddingProfile(config), embeddingProfile({ ...config, endpoint: "http://localhost:8888/api/embed" }));
    process.env.EMBEDDING_BASE_URL = "https://example.com";
    assert.throws(embeddingConfig, /local Ollama/);
  } finally { process.env = old; }
});

test("validates count, dimension, finite values and nonzero vectors", () => {
  assert.deepEqual(validateVectors([[1, 0, -1]], 1, 3), [[1, 0, -1]]);
  for (const value of [[], [[1, 2]], [[0, 0, 0]], [[NaN, 1, 0]], [[1e99, 0, 0]], [["1", 0, 0]]]) {
    assert.throws(() => validateVectors(value, 1, 3));
  }
});

test("local adapter batches, retries transient errors and reports token usage", async (t) => {
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, config.endpoint);
    const body = JSON.parse(String(options.body));
    assert.equal(body.truncate, false); assert.equal(body.model, "fixture");
    assert.deepEqual(body.input, ["session login", "database migration"]);
    attempts++;
    return attempts === 1 ? new Response(null, { status: 503 }) : Response.json({ embeddings: [[1, 0, 0], [0, 1, 0]], prompt_eval_count: 6 });
  });
  assert.deepEqual(await embedTexts(["session login", "database migration"], config), { vectors: [[1, 0, 0], [0, 1, 0]], tokens: 6 });
  assert.equal(attempts, 2);
});

test("permanent errors are not retried, malformed output rejected and redirects prohibited", async (t) => {
  let attempts = 0;
  const mocked = t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    attempts++; assert.equal(options.redirect, "error");
    return new Response(null, { status: 400 });
  });
  await assert.rejects(embedTexts(["x"], config), /HTTP 400/);
  assert.equal(attempts, 1);
  mocked.mock.mockImplementation(async () => Response.json({ embeddings: [[1, 2]] }));
  await assert.rejects(embedTexts(["x"], config), /dimension mismatch/);
  await assert.rejects(embedTexts([" "], config), /nonempty/);
});


test("Nomic uses distinct query and document task prefixes without truncation", async (t) => {
  const inputs: string[][] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    inputs.push(body.input);
    assert.equal(body.options.num_ctx, 8192);
    assert.equal(body.truncate, false);
    return Response.json({ embeddings: [[1, 0, 0]] });
  });
  const nomic = { ...config, model: "nomic-embed-text" };
  await embedTexts(["hello"], nomic);
  await embedTexts(["hello"], nomic, "query");
  assert.deepEqual(inputs, [["search_document: hello"], ["search_query: hello"]]);
});

test("context rejection isolates large batch inputs, pools all pieces, and preserves ordering", async (t) => {
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const { input, truncate } = JSON.parse(String(options.body));
    assert.equal(truncate, false);
    if (input.some((text: string) => Array.from(text).length > 4)) return Response.json({ error: "the input length exceeds the context length" }, { status: 400 });
    seen.push(...input);
    return Response.json({ embeddings: input.map((text: string) => text.includes("a") ? [1, 0, 0] : [0, 1, 0]), prompt_eval_count: input.reduce((n: number, text: string) => n + Array.from(text).length, 0) });
  });
  const result = await embedTexts(["ok", "aaaabbbb", "界🌍界🌍界🌍"], config);
  assert.deepEqual(result.vectors[0], [0, 1, 0]);
  assert(Math.abs(result.vectors[1][0] - Math.SQRT1_2) < 1e-6);
  assert(Math.abs(result.vectors[1][1] - Math.SQRT1_2) < 1e-6);
  assert.deepEqual(result.vectors[2], [0, 1, 0]);
  assert.equal(result.tokens, 16);
  assert.equal(seen.slice(1, 3).join(""), "aaaabbbb");
  assert.equal(seen.slice(3).join(""), "界🌍界🌍界🌍");
});

test("unfixable context errors stop without endless recursion", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ error: "the input length exceeds the context length" }, { status: 400 });
  });
  await assert.rejects(embedTexts(["a"], config), /one character/);
  assert.equal(calls, 1);
});
