import assert from "node:assert/strict";
import { test } from "node:test";
import { excerpt } from "../lib/explain/excerpt";
import { generateClaims, generationConfig } from "../lib/explain/generate";
import type { Evidence } from "../lib/explain/types";
import { readNdjson } from "../lib/understanding/ndjson";

const evidence: Evidence[] = [{ id: "E1", kind: "source", path: "fixture.ts", lineStart: 1, lineEnd: 1, text: 'const message = "café";' }];
const config = { endpoint: "http://127.0.0.1:11434/api/chat", model: "fixture-model" };
const claim = { section: "answer", text: 'The value contains "café" and a closing brace }.', citations: ["E1"] };

test("only complete claims with supplied citations stream before the model finishes", async t => {
  let output!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(controller) { output = controller; } });
  const push = (value: string, done = false) => {
    const bytes = new TextEncoder().encode(JSON.stringify({ message: { content: value }, done }) + "\n");
    const split = bytes.indexOf(195) + 1; // Split the multibyte é when present.
    output.enqueue(bytes.slice(0, split));
    output.enqueue(bytes.slice(split));
  };
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    assert.equal(body.stream, true);
    assert.deepEqual(body.format.properties.claims.items.properties.citations.items.enum, ["E1"]);
    return new Response(stream);
  });
  const iterator = generateClaims({ kind: "chat", question: "What is the value?", evidence }, config);
  push('{"claims": [');
  push(JSON.stringify(claim));
  assert.deepEqual(await iterator.next(), { done: false, value: claim });
  push(",", false);
  push(JSON.stringify({ ...claim, citations: ["E2"] }));
  await assert.rejects(iterator.next(), /invalid or uncited/);
});

test("empty cited output can abstain, while a truncated envelope fails", async t => {
  let payload = { message: { content: '{"claims":[]}' }, done: true };
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(payload)));
  const request = { kind: "chat" as const, question: "Unknown", evidence };
  assert.deepEqual(await Array.fromAsync(generateClaims(request, config)), []);
  payload = { message: { content: `{"claims":[${JSON.stringify(claim)}]` }, done: true };
  await assert.rejects(Array.fromAsync(generateClaims(request, config)), /invalid or uncited/);
  payload = { message: { content: JSON.stringify({ claims: [{ ...claim, text: "This cites an invented source (E99)." }] }) }, done: true };
  await assert.rejects(Array.fromAsync(generateClaims(request, config)), /invalid or uncited/);
});

test("excerpt line ranges use complete indexed lines and NDJSON has a byte limit", async () => {
  assert.deepEqual(excerpt("\nverylongline\nabc\ndef", 8, 2, 5), { lineStart: 10, lineEnd: 10, text: "abc" });
  assert.deepEqual(excerpt("intro\none\ntwo\nconst status = retryJob();", 12, 2, 100, ["retryjob"]),
    { lineStart: 14, lineEnd: 15, text: "two\nconst status = retryJob();" });
  await assert.rejects(Array.fromAsync(readNdjson(new Response('{"length":1}').body!, 5)), /size limit/);
});

test("generation rejects remote origins and cloud model variants", t => {
  const previousUrl = process.env.GENERATION_BASE_URL;
  const previousModel = process.env.GENERATION_MODEL;
  t.after(() => {
    if (previousUrl === undefined) delete process.env.GENERATION_BASE_URL;
    else process.env.GENERATION_BASE_URL = previousUrl;
    if (previousModel === undefined) delete process.env.GENERATION_MODEL;
    else process.env.GENERATION_MODEL = previousModel;
  });
  process.env.GENERATION_MODEL = "qwen2.5-coder:7b";
  process.env.GENERATION_BASE_URL = "https://example.com";
  assert.throws(generationConfig, /local Ollama origin/);
  process.env.GENERATION_BASE_URL = "http://127.0.0.1:11434";
  process.env.GENERATION_MODEL = "gpt-oss:120b-cloud";
  assert.throws(generationConfig, /locally installed/);
});
