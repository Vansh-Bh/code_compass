import assert from "node:assert/strict";
import { after, before, beforeEach, test, mock } from "node:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "dotenv";
import * as tar from "tar";
import { eq, sql, and } from "drizzle-orm";

config({ path: ".env.local", quiet: true });
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("Set TEST_DATABASE_URL to a dedicated PostgreSQL database ending in _test; integration tests never use DATABASE_URL as a fallback.");
const target = new URL(testUrl);
if (!decodeURIComponent(target.pathname).endsWith("_test")) throw new Error("Test database name must end in _test");
if (process.env.DATABASE_URL) {
  const app = new URL(process.env.DATABASE_URL);
  if (app.hostname === target.hostname && (app.port || "5432") === (target.port || "5432") && app.pathname === target.pathname) {
    throw new Error("TEST_DATABASE_URL must not target the application database");
  }
}
process.env.DATABASE_URL = testUrl;
const { db } = await import("../lib/db/client");
const { repos, repoFiles, jobs, symbols, symbolEdges } = await import("../lib/db/schema");
const { runIngestion } = await import("../lib/ingest/pipeline");
const { getCallees, getCallers, getNeighbors, getTestsOf } = await import("../lib/graph/traverse");
const owner = "codecompass-graph-fixture";
let tmp: string;
let archive: Uint8Array;
let revision = "a".repeat(40);

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "codecompass-graph-test-"));
  mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    assert(url.startsWith(`https://api.github.com/repos/${owner}/`), `Unexpected network request: ${url}`);
    if (url.includes("/commits/")) return Response.json({ sha: revision });
    return new Response(Buffer.from(archive), { status: 200 });
  });
});
beforeEach(async () => { revision = "a".repeat(40); await db.delete(repos).where(eq(repos.owner, owner)); });
after(async () => {
  mock.restoreAll();
  try { await db.delete(repos).where(eq(repos.owner, owner)); }
  finally {
    await db.$client.end();
    if (tmp) await fs.rm(tmp, { recursive: true, force: true });
  }
});

async function archiveOf(files: Record<string, string>) {
  const dir = await fs.mkdtemp(path.join(tmp, "archive-"));
  const root = path.join(dir, "repo-sha");
  await fs.mkdir(root);
  for (const [name, content] of Object.entries(files)) {
    const dest = path.join(root, name);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, content);
  }
  const filename = path.join(dir, "repo.tgz");
  await tar.c({ cwd: dir, file: filename, gzip: true }, ["repo-sha"]);
  archive = await fs.readFile(filename);
}

async function jobFor(name: string) {
  const [repo] = await db.insert(repos).values({ owner, name, defaultBranch: "main" }).returning();
  const [job] = await db.insert(jobs).values({ repoId: repo.id }).returning();
  return { repo, job };
}
const names = (rows: { name: string }[]) => rows.map((s) => s.name).sort();

test("fixture ingestion persists bindings, traverses chains/cycles, and replaces old graph on re-ingestion", async () => {
  await archiveOf({
    "main.ts": 'import def, { branch as aliased } from "./util.js"; import * as ns from "./util.js"; export function entry(){ def(); aliased(); ns.leaf(); }',
    "util.ts": 'export default function start(){ middle(); }\nfunction middle(){ leaf(); }\nexport function leaf(){ start(); }\nexport function branch(){ leaf(); }\nfunction disconnected(){}',
    "util.test.ts": 'import { leaf as check } from "./util"; import * as ns from "./util"; check(); ns.branch();',
  });
  const { repo, job } = await jobFor("success");
  const result = await runIngestion(job.id);
  assert(result);
  assert.equal(result.fileCount, 3);
  assert(result.edgeCount > 0);
  const [savedJob] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  const [savedRepo] = await db.select().from(repos).where(eq(repos.id, repo.id));
  assert.equal(savedJob.status, "done"); assert.equal(savedRepo.status, "ready");
  const rows = await db.select().from(symbols).where(eq(symbols.repoId, repo.id));
  const id = (name: string) => rows.find((s) => s.name === name)!.id;
  assert.deepEqual(names(await getCallees(id("entry"))), ["branch", "leaf", "middle", "start"]);
  assert.deepEqual(names(await getCallers(id("middle"))), ["branch", "entry", "leaf", "start"]);
  assert.deepEqual(names(await getCallees(id("start"), 1)), ["middle"]);
  assert.deepEqual(names(await getCallees(id("start"), 2)), ["leaf", "middle"]);
  assert.deepEqual(names(await getCallers(id("middle"), 1)), ["start"]);
  assert.deepEqual(names(await getCallers(id("middle"), 2)), ["entry", "leaf", "start"]);
  assert.deepEqual(await getCallees(id("entry"), 0), []);
  assert.deepEqual(await getCallers(id("entry"), 0), []);
  assert.deepEqual(await getCallers(id("disconnected")), []);
  assert.deepEqual(await getCallees(-1), []);
  assert.deepEqual(names(await getCallees(id("start"), 32)), ["leaf", "middle"]);
  for (const depth of [-1, 1.5, 33, NaN, Infinity]) {
    await assert.rejects(getCallees(id("start"), depth), RangeError);
    await assert.rejects(getCallers(id("start"), depth), RangeError);
  }
  assert.equal((await getTestsOf(id("leaf"))).length, 1);
  assert.equal((await getTestsOf(id("branch"))).length, 1);
  assert((await getNeighbors(id("leaf"))).some((n) => n.edgeType === "tested_by" && n.direction === "in"));
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(repoFiles).where(eq(repoFiles.repoId, repo.id));
  assert.equal(count, 3);
  await archiveOf({ "replacement.ts": "export function only() {}" });
  const [again] = await db.insert(jobs).values({ repoId: repo.id }).returning();
  const replacement = await runIngestion(again.id);
  assert(replacement);
  assert.equal(replacement.symbolCount, 1); assert.equal(replacement.edgeCount, 0);
  assert.deepEqual(await getCallers(id("middle")), []);
  assert.deepEqual((await db.select().from(symbols).where(eq(symbols.repoId, repo.id))).map((s) => s.name), ["only"]);
});

test("a failure after the first edge batch rolls back every edge and fails the job/repository", async () => {
  const helpers = Array.from({ length: 600 }, (_, i) => `f${i}`);
  await archiveOf({
    "main.ts": `import { ${helpers.join(",")} } from "./util"; function run(){ ${helpers.map((name) => `${name}();`).join(" ")} }`,
    "util.ts": helpers.map((name) => `export function ${name}(){}`).join("\n"),
  });
  const { repo, job } = await jobFor("rollback");
  // Database fault injection: allow one entire 500-row batch, then reject.
  await db.execute(sql`CREATE FUNCTION codecompass_test_reject_edges() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (SELECT count(*) FROM symbol_edges) >= 500 THEN
        RAISE EXCEPTION 'injected graph batch failure';
      END IF;
      RETURN NEW;
    END;
  $$`);
  try {
    await db.execute(sql`CREATE TRIGGER codecompass_test_reject_edges BEFORE INSERT ON symbol_edges FOR EACH ROW EXECUTE FUNCTION codecompass_test_reject_edges()`);
    await assert.rejects(runIngestion(job.id), /Graph step failed/);
    const [savedJob] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    const [savedRepo] = await db.select().from(repos).where(eq(repos.id, repo.id));
    assert.equal(savedJob.status, "failed"); assert.match(savedJob.error!, /Graph step failed/);
    assert.equal(savedRepo.status, "failed");
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(symbolEdges);
    assert.equal(count, 0, "the successfully inserted first batch must also roll back");
  } finally {
    await db.execute(sql`DROP TRIGGER IF EXISTS codecompass_test_reject_edges ON symbol_edges`);
    await db.execute(sql`DROP FUNCTION codecompass_test_reject_edges()`);
  }
});


test("concurrent enqueue deduplicates, locks exclude workers, abandoned running jobs recover, empty snapshots clear files", async () => {
  const { enqueueIngestion } = await import("../lib/ingest/queue");
  const queued = await Promise.all(Array.from({ length: 8 }, () => enqueueIngestion(owner, "queue", true)));
  assert.equal(new Set(queued.map((r) => r.job!.id)).size, 1);
  const { repo, job } = queued[0];
  assert(job);
  const client = await db.$client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(73421, $1)", [repo.id]);
    assert.equal(await runIngestion(job.id), undefined);
    assert.equal((await db.select().from(jobs).where(eq(jobs.id, job.id)))[0].status, "pending");
  } finally { await client.query("SELECT pg_advisory_unlock(73421, $1)", [repo.id]); client.release(); }
  await db.update(jobs).set({ status: "running" }).where(eq(jobs.id, job.id));
  await archiveOf({ "main.ts": "export function old(){}" });
  assert(await runIngestion(job.id));
  assert.equal(await runIngestion(job.id), undefined, "terminal jobs cannot rerun");
  const skipped = await enqueueIngestion(owner, "queue");
  assert.equal(skipped.job!.id, job.id);
  const forced = await enqueueIngestion(owner, "queue", true);
  await archiveOf({});
  assert(await runIngestion(forced.job!.id));
  assert.deepEqual(await db.select().from(repoFiles).where(eq(repoFiles.repoId, repo.id)), []);
});

test("failed re-ingestion preserves the previous complete snapshot", async () => {
  const { enqueueIngestion } = await import("../lib/ingest/queue");
  const initial = await enqueueIngestion(owner, "preserve");
  await archiveOf({ "old.ts": "export function previous(){}" });
  await runIngestion(initial.job!.id);
  const next = await enqueueIngestion(owner, "preserve", true);
  await archiveOf({ "new.ts": "function a(){ b(); } function b(){}" });
  await db.execute(sql`CREATE FUNCTION codecompass_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fault'; END; $$`);
  try {
    await db.execute(sql`CREATE TRIGGER codecompass_test_fail BEFORE INSERT ON symbol_edges FOR EACH ROW EXECUTE FUNCTION codecompass_test_fail()`);
    await assert.rejects(runIngestion(next.job!.id), /Graph step failed/);
    assert.deepEqual((await db.select().from(repoFiles).where(eq(repoFiles.repoId, initial.repo.id))).map((f) => f.path), ["old.ts"]);
    assert.deepEqual((await db.select().from(symbols).where(eq(symbols.repoId, initial.repo.id))).map((s) => s.name), ["previous"]);
    const { searchKeywords } = await import("../lib/retrieval/search");
    assert((await searchKeywords("previous", initial.repo.id)).length > 0);
    assert.deepEqual(await searchKeywords("fault", initial.repo.id), []);
  } finally {
    await db.execute(sql`DROP TRIGGER IF EXISTS codecompass_test_fail ON symbol_edges`);
    await db.execute(sql`DROP FUNCTION codecompass_test_fail()`);
  }
});


test("HTTP ingestion returns accepted jobs without fetching and rejects invalid input", async () => {
  const { POST } = await import("../app/api/ingest/route");
  const invalid = await POST(new Request("http://localhost/api/ingest", { method: "POST", body: "{" }));
  assert.equal(invalid.status, 400);
  const badName = await POST(new Request("http://localhost/api/ingest", { method: "POST", body: JSON.stringify({ owner, name: "../escape" }) }));
  assert.equal(badName.status, 400);
  const responses = await Promise.all(Array.from({ length: 4 }, () => POST(new Request("http://localhost/api/ingest", { method: "POST", body: JSON.stringify({ owner, name: "http" }) }))));
  const bodies = await Promise.all(responses.map((r) => r.json()));
  assert(responses.every((r) => r.status === 202));
  assert.equal(new Set(bodies.map((b) => b.job.id)).size, 1);
  assert(bodies.every((b) => b.job.status === "pending"));
});


test("retrieval retains exact evidence, isolates repos and atomically replaces chunks/revisions", async () => {
  const { chunks, fileContents } = await import("../lib/db/schema");
  const { searchKeywords } = await import("../lib/retrieval/search");
  const { enqueueIngestion } = await import("../lib/ingest/queue");
  const queued = await enqueueIngestion(owner, "retrieval");
  const source = "// session authentication\nexport function authenticate(){ return true; }";
  await archiveOf({ "auth.ts": source, "README.md": "# Authentication\nSession authentication validates credentials.",
    "invalid.py": "binary\0", "oversized.md": "x".repeat(1024 * 1024 + 1) });
  const result = await runIngestion(queued.job!.id);
  assert(result); assert.equal(result.retainedFileCount, 2);
  assert.equal(result.revision, "a".repeat(40));
  const files = await db.select().from(repoFiles).where(eq(repoFiles.repoId, queued.repo.id));
  const auth = files.find((f) => f.path === "auth.ts")!;
  const [retained] = await db.select().from(fileContents).where(eq(fileContents.fileId, auth.id));
  assert.equal(retained.content, source); assert.equal(retained.contentHash.length, 64);
  const results = await searchKeywords("session authentication", queued.repo.id);
  assert(results.length >= 2);
  assert(results.every((r) => r.revision === "a".repeat(40)));
  assert(results.some((r) => r.sourceType === "doc"));
  const symbolResults = await searchKeywords("authenticate", queued.repo.id);
  // Diversification may retain a higher-scored source window instead of the
  // contained symbol. Both modes must preserve the original cited evidence.
  assert(symbolResults.some((r) => r.path === "auth.ts" && r.lineStart <= 2 && r.lineEnd >= 2));
  const rawSymbolResults = await searchKeywords("authenticate", queued.repo.id, 10, { scope: "all", deduplicate: false });
  assert(rawSymbolResults.some((r) => r.symbolId !== null && r.lineStart === 2));
  for (const row of results) {
    const original = row.path === "auth.ts" ? source : "# Authentication\nSession authentication validates credentials.";
    assert.equal(row.content, original.split("\n").slice(Number(row.lineStart) - 1, Number(row.lineEnd)).join("\n"));
  }
  assert.deepEqual(await searchKeywords("session authentication", queued.repo.id), results);
  assert.deepEqual(await searchKeywords("session authentication", queued.repo.id + 9999), []);
  assert.deepEqual(await searchKeywords("the", queued.repo.id), []);
  await assert.rejects(searchKeywords("x", queued.repo.id, 51), RangeError);
  await assert.rejects(searchKeywords("x".repeat(1001), queued.repo.id), RangeError);
  revision = "b".repeat(40);
  const again = await enqueueIngestion(owner, "retrieval", true);
  await archiveOf({ "README.md": "# Replacement\nDifferent information" });
  await runIngestion(again.job!.id);
  assert.deepEqual(await searchKeywords("authentication", queued.repo.id), []);
  const savedChunks = await db.select().from(chunks).where(eq(chunks.repoId, queued.repo.id));
  assert.equal(savedChunks.length, 1);
  assert.equal(savedChunks[0].revision, "b".repeat(40));
  assert.equal((await db.select().from(repos).where(eq(repos.id, queued.repo.id)))[0].analyzedRevision, "b".repeat(40));
  assert.deepEqual(await db.select().from(fileContents).where(eq(fileContents.fileId, auth.id)), []);
});


test("invalid revision fails before any snapshot is replaced", async () => {
  const { repo, job } = await jobFor("invalid-revision");
  revision = "main";
  await assert.rejects(runIngestion(job.id), /Invalid immutable commit SHA/);
  assert.equal((await db.select().from(repos).where(eq(repos.id, repo.id)))[0].analyzedRevision, null);
});


test("semantic indexing resumes batches, isolates profiles, ranks by cosine and cascades on replacement", async (t) => {
  const { chunkEmbeddings, chunks } = await import("../lib/db/schema");
  const { indexEmbeddings } = await import("../lib/embeddings/index");
  const { searchSimilar } = await import("../lib/embeddings/search");
  const { searchKeywords } = await import("../lib/retrieval/search");
  const config = { provider: "ollama" as const, model: "fixture", dimensions: 3, endpoint: "http://localhost:11434/api/embed" };
  const { repo } = await jobFor("semantic");
  await db.update(repos).set({ analyzedRevision: "a".repeat(40) }).where(eq(repos.id, repo.id));
  const [file] = await db.insert(repoFiles).values({ repoId: repo.id, path: "sessions.ts", classification: "source" }).returning();
  const [relevant] = await db.insert(chunks).values({ repoId: repo.id, fileId: file.id, sourceType: "source", revision: "a".repeat(40), lineStart: 1, lineEnd: 1, content: "Validate user sessions and credentials" }).returning();
  for (let i = 0; i < 17; i++) await db.insert(chunks).values({ repoId: repo.id, fileId: file.id, sourceType: "source", revision: "a".repeat(40), lineStart: i + 2, lineEnd: i + 2, content: `Render decorative particle animation ${i}` });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    calls++;
    if (calls === 2) return new Response(null, { status: 400 });
    const { input } = JSON.parse(String(options.body));
    return Response.json({ embeddings: input.map((text: string) => /sessions|sign in/.test(text) ? [1, 0, 0] : [0, 1, 0]), prompt_eval_count: input.length * 3 });
  });
  await assert.rejects(indexEmbeddings(repo.id, config), /HTTP 400/);
  assert.equal((await db.select().from(chunkEmbeddings)).length, 16);
  await assert.rejects(searchSimilar("sign in", repo.id, 10, config), /incomplete/);
  assert.equal((await indexEmbeddings(repo.id, config)).indexed, 2);
  assert.equal((await indexEmbeddings(repo.id, config)).indexed, 0);
  const matches = await searchSimilar("sign in", repo.id, 3, config);
  assert.equal(matches[0].id, relevant.id);
  assert.equal(matches[0].score, 1);
  assert.deepEqual(await searchKeywords("sign in", repo.id), []);
  assert.deepEqual(await searchSimilar("sign in", repo.id + 999, 10, config), []);
  await assert.rejects(searchSimilar("sign in", repo.id, 10, { ...config, model: "different" }), /incomplete/);
  // A different vector dimension/profile must never enter this cosine operation.
  await db.insert(chunkEmbeddings).values({ chunkId: relevant.id, profile: "other-space", dimensions: 2, embedding: [1, 0] });
  assert.equal((await searchSimilar("sign in", repo.id, 1, config))[0].id, relevant.id);
  await db.delete(repoFiles).where(eq(repoFiles.id, file.id));
  assert.deepEqual(await db.select().from(chunkEmbeddings), []);
});


test("migration command records upgrades once and rolls back failed SQL with its ledger", async () => {
  const { runMigrations } = await import("../lib/db/migrate");
  const client = await db.$client.connect();
  const dir = await fs.mkdtemp(path.join(tmp, "migrations-"));
  const log: string[] = [];
  try {
    await runMigrations(client, path.resolve("migrations"), (line) => log.push(line));
    await runMigrations(client, path.resolve("migrations"), (line) => log.push(line));
    assert(log.includes("Database is up to date."));
    const rows = await client.query("SELECT name FROM codecompass_migrations ORDER BY name");
    assert.deepEqual(rows.rows.map((r) => r.name), ["0001_retrieval.sql", "0002_embeddings.sql", "0003_issues.sql", "0004_pr_evidence.sql"]);
    const file = path.join(dir, "9999_failure.sql");
    await fs.writeFile(file, "BEGIN; CREATE TABLE migration_rollback_probe(id integer); SELECT * FROM codecompass_nonexistent_table; COMMIT;");
    await assert.rejects(runMigrations(client, dir, () => {}), /Migration failed/);
    assert.equal((await client.query("SELECT to_regclass('migration_rollback_probe') AS probe")).rows[0].probe, null);
    assert.equal((await client.query("SELECT name FROM codecompass_migrations WHERE name='9999_failure.sql'")).rowCount, 0);
    await fs.writeFile(file, "BEGIN; CREATE TABLE migration_rollback_probe(id integer); COMMIT;");
    await runMigrations(client, dir, () => {});
    await fs.appendFile(file, "\n-- changed after application");
    await assert.rejects(runMigrations(client, dir, () => {}), /Previously applied migration changed/);
  } finally {
    await client.query("DROP TABLE IF EXISTS migration_rollback_probe");
    await client.query("DELETE FROM codecompass_migrations WHERE name='9999_failure.sql'");
    client.release();
  }
});


test("embedding connection loss is handled, prevents stale writes and resumes saved batches", async (t) => {
  const { chunks, chunkEmbeddings } = await import("../lib/db/schema");
  const { indexEmbeddings } = await import("../lib/embeddings/index");
  const config = { provider: "ollama" as const, model: "connection-fixture", dimensions: 3, endpoint: "http://localhost:11434/api/embed" };
  const { repo } = await jobFor("disconnect");
  await db.update(repos).set({ analyzedRevision: "a".repeat(40) }).where(eq(repos.id, repo.id));
  const [file] = await db.insert(repoFiles).values({ repoId: repo.id, path: "fixture.ts", classification: "source" }).returning();
  for (let i = 0; i < 18; i++) await db.insert(chunks).values({ repoId: repo.id, fileId: file.id,
    sourceType: "source", revision: "a".repeat(40), lineStart: i + 1, lineEnd: i + 1, content: `fixture ${i}` });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    calls++;
    const { input } = JSON.parse(String(options.body));
    if (calls === 2) {
      const { rows } = await db.execute(sql`SELECT pid FROM pg_locks WHERE locktype='advisory' AND classid=73421::oid AND objid=${repo.id}::oid AND granted`);
      assert.equal(rows.length, 1);
      await db.execute(sql`SELECT pg_terminate_backend(${Number(rows[0].pid)})`);
      // Allow pg's asynchronous connection error event to be delivered during
      // provider inference, precisely the original unhandled-error scenario.
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return Response.json({ embeddings: input.map(() => [1, 0, 0]), prompt_eval_count: input.length });
  });
  await assert.rejects(indexEmbeddings(repo.id, config), /Database connection lost.*resume/);
  assert.equal((await db.select().from(chunkEmbeddings)).length, 16, "in-flight batch must not write after losing the lock");
  const result = await indexEmbeddings(repo.id, config);
  assert.equal(result.indexed, 2);
  assert.equal((await db.select().from(chunkEmbeddings)).length, 18);
});


test("project search excludes reference/generated content, diversifies evidence and preserves raw access", async (t) => {
  const { chunks, chunkEmbeddings } = await import("../lib/db/schema");
  const { searchKeywords } = await import("../lib/retrieval/search");
  const { searchSimilar } = await import("../lib/embeddings/search");
  const { embeddingProfile } = await import("../lib/embeddings/provider");
  const { corpusExpression, classifyCorpus } = await import("../lib/retrieval/policy");
  const config = { provider: "ollama" as const, model: "relevance-fixture", dimensions: 3, endpoint: "http://localhost:11434/api/embed" };
  const { repo } = await jobFor("relevance");
  const profile = embeddingProfile(config);
  let missingReference: number | undefined;
  for (const [path, classification, content] of [
    ["docs/research/login.xml", "source", "login login login imported archive page"],
    ["LICENSE.md", "doc", "login license example"],
    ["public/app.min.js", "source", "login generated minified code"],
    ["public/sw.js", "source", "/* @generated */ login service worker"],
    ["README.md", "doc", "login documentation explains sessions"],
    ["src/auth.ts", "source", "login validates sessions"],
  ] as const) {
    const [file] = await db.insert(repoFiles).values({ repoId: repo.id, path, classification }).returning();
    const isCode = path === "src/auth.ts";
    const windows = isCode ? [[10, 20], [1, 80], [100, 110], [120, 130]] : [[1, 10]];
    for (const [lineStart, lineEnd] of windows) {
      const [chunk] = await db.insert(chunks).values({ repoId: repo.id, fileId: file.id, sourceType: isCode && lineStart === 10 ? "symbol" : classification === "doc" ? "doc" : "source",
        revision: "a".repeat(40), lineStart, lineEnd, content: `${content} ${lineStart}` }).returning();
      if (path === "LICENSE.md") { missingReference = chunk.id; continue; }
      await db.insert(chunkEmbeddings).values({ chunkId: chunk.id, profile, dimensions: 3,
        embedding: isCode ? [0.9, 0.1, 0] : path === "README.md" ? [0.8, 0.2, 0] : [1, 0, 0] });
    }
  }
  t.mock.method(globalThis, "fetch", async () => Response.json({ embeddings: [[1, 0, 0]], prompt_eval_count: 1 }));
  const defaultKeyword = await searchKeywords("login", repo.id);
  const defaultSemantic = await searchSimilar("login", repo.id, 10, config);
  for (const rows of [defaultKeyword, defaultSemantic]) {
    assert(rows.some((r) => r.path === "src/auth.ts"));
    assert(rows.some((r) => r.path === "README.md"));
    assert(rows.every((r) => ["application", "documentation"].includes(r.corpus)));
    assert(rows.filter((r) => r.path === "src/auth.ts").length <= 2);
    assert(!rows.some((r) => r.path === "src/auth.ts" && r.lineStart === 1), "contained source window should not duplicate the higher-ranked symbol");
  }
  const rawKeyword = await searchKeywords("login", repo.id, 50, { scope: "all", deduplicate: false });
  assert(rawKeyword.some((r) => r.corpus === "reference"));
  assert(rawKeyword.some((r) => r.corpus === "generated"));
  assert.equal(rawKeyword.filter((r) => r.path === "src/auth.ts").length, 4);
  await assert.rejects(searchSimilar("login", repo.id, 10, config, { scope: "all" }), /incomplete/);
  await db.insert(chunkEmbeddings).values({ chunkId: missingReference!, profile, dimensions: 3, embedding: [1, 0, 0] });
  const rawSemantic = await searchSimilar("login", repo.id, 50, config, { scope: "all", deduplicate: false });
  assert.equal(rawSemantic.length, rawKeyword.length);
  const parity = await db.execute(sql`SELECT f.path,f.classification,c.content,${corpusExpression} AS corpus
    FROM chunks c JOIN repo_files f ON f.id=c.file_id WHERE c.repo_id=${repo.id}`);
  for (const row of parity.rows) assert.equal(row.corpus, classifyCorpus(String(row.path), String(row.classification), String(row.content)));
});


test("issue refresh paginates, upserts and removes missing open issues without touching analysis", async (t) => {
  const { issues } = await import("../lib/db/schema");
  const { github } = await import("../lib/mcp/github-client");
  const { refreshIssues } = await import("../lib/issues/refresh");
  const { repo } = await jobFor("issues");
  const item = (number: number, title = "Fix docs") => ({ number, title, body: "Steps to reproduce: expected docs, actual typo in README.md", state: "open" as const, labels: [{ name: "good first issue" }] });
  const calls: (string | undefined)[] = [];
  t.mock.method(github, "getIssues", async (_owner: string, _name: string, opts: { after?: string }) => {
    calls.push(opts.after);
    return opts.after ? { issues: [item(2)], totalCount: 2, pageInfo: { hasNextPage: false, endCursor: null } }
      : { issues: [item(1)], totalCount: 2, pageInfo: { hasNextPage: true, endCursor: "next" } };
  });
  assert.equal((await refreshIssues(repo.id)).openCount, 2);
  assert.deepEqual(calls, [undefined, "next"]);
  const saved = await db.select().from(issues).where(eq(issues.repoId, repo.id));
  assert.equal(saved.length, 2);
  assert.equal(saved[0].signals.version, "heuristic-v1");
  const fetch = t.mock.method(github, "getIssues", async () => ({ issues: [item(2, "Updated title")], totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null } }));
  await refreshIssues(repo.id);
  const updated = await db.select().from(issues).where(eq(issues.repoId, repo.id));
  assert.equal(updated.find((r) => r.number === 1)!.state, "not_open");
  assert.equal(updated.find((r) => r.number === 2)!.title, "Updated title");
  assert.equal(updated.find((r) => r.number === 2)!.id, saved.find((r) => r.number === 2)!.id);
  fetch.mock.mockImplementation(async () => ({ issues: [], totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null } }));
  await refreshIssues(repo.id);
  assert((await db.select().from(issues).where(eq(issues.repoId, repo.id))).every((r) => r.state === "not_open"));
  const [unchanged] = await db.select().from(repos).where(eq(repos.id, repo.id));
  assert.equal(unchanged.status, "pending"); assert(unchanged.issuesRefreshedAt);
  fetch.mock.mockImplementation(async () => ({ issues: [item(1)], totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null } }));
  const { POST } = await import("../app/api/issues/refresh/route");
  const response = await POST(new Request("http://localhost/api/issues/refresh", { method: "POST", body: JSON.stringify({ repoId: repo.id }) }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).openCount, 1);
  const [reopened] = await db.select().from(issues).where(and(eq(issues.repoId, repo.id), eq(issues.number, 1)));
  assert.equal(reopened.state, "open"); assert.equal(reopened.id, saved.find((r) => r.number === 1)!.id);
});

test("failed or incomplete issue refresh preserves rows/timestamp and excludes concurrent refresh", async (t) => {
  const { issues } = await import("../lib/db/schema");
  const { github } = await import("../lib/mcp/github-client");
  const { refreshIssues } = await import("../lib/issues/refresh");
  const { repo } = await jobFor("issue-failure");
  const item = { number: 1, title: "Original", body: null, state: "open" as const, labels: [] };
  const fetch = t.mock.method(github, "getIssues", async () => ({ issues: [item], totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null } }));
  await refreshIssues(repo.id);
  const [before] = await db.select().from(repos).where(eq(repos.id, repo.id));
  fetch.mock.mockImplementation(async () => { throw new Error("provider unavailable"); });
  await assert.rejects(refreshIssues(repo.id), /provider unavailable/);
  fetch.mock.mockImplementation(async () => ({ issues: [], totalCount: 4, pageInfo: { hasNextPage: false, endCursor: null } }));
  await assert.rejects(refreshIssues(repo.id), /incomplete issue list/);
  fetch.mock.mockImplementation(async () => ({ issues: [item], totalCount: 4, pageInfo: { hasNextPage: true, endCursor: "loop" } }));
  await assert.rejects(refreshIssues(repo.id), /did not advance/);
  let cursorNumber = 0;
  fetch.mock.mockImplementation(async () => ({ issues: [{ ...item, number: ++cursorNumber }], totalCount: 20,
    pageInfo: { hasNextPage: true, endCursor: String(cursorNumber) } }));
  await assert.rejects(refreshIssues(repo.id), /refresh limit/);
  assert.equal((await db.select().from(issues).where(eq(issues.repoId, repo.id)))[0].title, "Original");
  assert.equal((await db.select().from(repos).where(eq(repos.id, repo.id)))[0].issuesRefreshedAt!.toISOString(), before.issuesRefreshedAt!.toISOString());
  const lock = await db.$client.connect();
  try {
    await lock.query("SELECT pg_advisory_lock(73424, $1)", [repo.id]);
    await assert.rejects(refreshIssues(repo.id), (error: unknown) => (error as { status: number }).status === 409);
  } finally { await lock.query("SELECT pg_advisory_unlock(73424, $1)", [repo.id]); lock.release(); }
});

test("issues can be refreshed before ingestion and ingestion reuses their repository", async (t) => {
  const { issues } = await import("../lib/db/schema");
  const { github } = await import("../lib/mcp/github-client");
  const { POST } = await import("../app/api/issues/refresh/route");
  const { enqueueIngestion } = await import("../lib/ingest/queue");
  const { issueRefreshRequest } = await import("../lib/issues/request");
  t.mock.method(github, "getIssues", async (requestedOwner: string, name: string) => {
    assert.equal(requestedOwner, owner); assert.equal(name, "before-ingestion");
    return { issues: [{ number: 7, title: "Fix first issue", body: null, state: "open", labels: [] }],
      totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null } };
  });
  const response = await POST(new Request("http://localhost/api/issues/refresh", { method: "POST",
    body: JSON.stringify({ owner: ` ${owner.toUpperCase()} `, name: " Before-Ingestion " }) }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.openCount, 1);
  const [repo] = await db.select().from(repos).where(eq(repos.id, result.repoId));
  assert.equal(repo.status, "pending"); assert.equal(repo.analyzedRevision, null);
  assert(repo.issuesRefreshedAt);
  assert.deepEqual(await db.select().from(jobs).where(eq(jobs.repoId, repo.id)), []);
  assert.deepEqual(await db.select().from(repoFiles).where(eq(repoFiles.repoId, repo.id)), []);
  const [saved] = await db.select().from(issues).where(eq(issues.repoId, repo.id));
  assert.equal(saved.number, 7);

  const queued = await enqueueIngestion(owner.toUpperCase(), "BEFORE-INGESTION");
  assert.equal(queued.repo.id, repo.id); assert.equal(queued.skipped, false); assert(queued.job);
  await archiveOf({ "main.ts": "export function ready() { return true; }" });
  await runIngestion(queued.job.id);
  const [ready] = await db.select().from(repos).where(eq(repos.id, repo.id));
  assert.equal(ready.status, "ready");
  assert.equal(ready.issuesRefreshedAt!.toISOString(), repo.issuesRefreshedAt!.toISOString());
  assert.equal((await db.select().from(issues).where(eq(issues.repoId, repo.id)))[0].id, saved.id);
  const refreshed = await POST(new Request("http://localhost/api/issues/refresh", { method: "POST",
    body: JSON.stringify(issueRefreshRequest({ repoId: repo.id }, {})) }));
  assert.equal(refreshed.status, 200); assert.equal((await refreshed.json()).repoId, repo.id);
  assert.equal((await db.select().from(repos).where(eq(repos.id, repo.id)))[0].status, "ready");
  const fromRoute = await POST(new Request("http://localhost/api/issues/refresh", { method: "POST",
    body: JSON.stringify(issueRefreshRequest({}, { owner, name: "before-ingestion" })) }));
  assert.equal(fromRoute.status, 200); assert.equal((await fromRoute.json()).repoId, repo.id);
});

test("pre-ingestion issue refresh rolls back new identities on failure and respects the enqueue lock", async (t) => {
  const { github } = await import("../lib/mcp/github-client");
  const { refreshIssues } = await import("../lib/issues/refresh");
  const fetch = t.mock.method(github, "getIssues", async () => { throw new Error("provider unavailable"); });
  const target = { owner, name: "before-failure" };
  await assert.rejects(refreshIssues(target), /provider unavailable/);
  const findRepo = () => db.select().from(repos).where(and(eq(repos.owner, owner), eq(repos.name, target.name)));
  assert.deepEqual(await findRepo(), []);
  fetch.mock.mockImplementation(async () => ({ issues: [], totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null } }));
  const lock = await db.$client.connect();
  try {
    await lock.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [`${owner}/${target.name}`]);
    await assert.rejects(refreshIssues(target), (error: unknown) => (error as { status: number }).status === 409);
    assert.deepEqual(await findRepo(), []);
  } finally {
    await lock.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [`${owner}/${target.name}`]); lock.release();
  }
  assert.equal((await refreshIssues(target)).openCount, 0);
  assert((await findRepo())[0].issuesRefreshedAt);
});

test("issue HTTP route validates input and reports missing repositories", async () => {
  const { POST } = await import("../app/api/issues/refresh/route");
  for (const body of ["{", ...[null, [], {}, { repoId: "19" }, { repoId: -1 }, { owner },
    { owner, name: "../bad" }, { owner: "/bad", name: "repo" }, { owner, name: ".." },
    { owner, name: "repo", repoId: 1 }].map((value) => JSON.stringify(value))]) {
    assert.equal((await POST(new Request("http://localhost/api/issues/refresh", { method: "POST", body }))).status, 400);
  }
  assert.equal((await POST(new Request("http://localhost/api/issues/refresh", { method: "POST", body: JSON.stringify({ repoId: 2147483647 }) }))).status, 404);
});


test("saved PR evidence preserves reviews, marks changed snapshots stale and rolls back failures", async () => {
  const { savePREvidence } = await import("../lib/issues/save-pr-evidence");
  const { issues, prEvidence, issuePRReviews } = await import("../lib/db/schema");
  const { scoreDifficulty } = await import("../lib/scoring/difficulty");
  const { repo } = await jobFor("pr-save");
  await db.insert(issues).values({repoId:repo.id, number:7, title:"Fix", body:null, labels:[], state:"open", ...scoreDifficulty({body:null,labels:[]}), fetchedAt:new Date()});
  let title = "Initial", fail = false;
  const source = {async readPullRequest(_o:string,_r:string,_n:number,method:string) {
    if (fail) throw new Error("provider failed");
    return method === "get" ? {number:12,title,body:"References #7",merged:false,state:"open",changed_files:1,head:{sha:"a".repeat(40)},base:{sha:"b".repeat(40)}}
      : [{filename:"src/fix.ts",status:"modified",additions:1}];
  }};
  const first = await savePREvidence(source, owner, repo.name, 12);
  assert.equal(first.reviewedIssue, null);
  assert.equal((await db.select().from(issuePRReviews)).length, 0);
  await assert.rejects(savePREvidence(source,owner,repo.name,12,{issueNumber:7,confirmed:false,note:"Reviewed"}), /confirmation/);
  await savePREvidence(source,owner,repo.name,12,{issueNumber:7,confirmed:true,note:"Reviewed the diff against this issue"});
  const [review] = await db.select().from(issuePRReviews);
  const unchanged = await savePREvidence(source,owner,repo.name,12);
  assert.equal(unchanged.savedId, first.savedId);
  assert.equal((await db.select().from(prEvidence))[0].fingerprint, review.fingerprint);
  title = "Updated";
  await savePREvidence(source,owner,repo.name,12);
  const [updated] = await db.select().from(prEvidence);
  assert.notEqual(updated.fingerprint, review.fingerprint);
  assert.equal((await db.select().from(issuePRReviews))[0].report.title, "Initial");
  title = "Must roll back";
  await assert.rejects(savePREvidence(source,owner,repo.name,12,{issueNumber:999,confirmed:true,note:"No cached issue"}), /not cached/);
  fail = true;
  await assert.rejects(savePREvidence(source,owner,repo.name,12), /provider failed/);
  assert.equal((await db.select().from(prEvidence))[0].report.title, "Updated");
  fail = false;
  await savePREvidence(source,owner,repo.name,12,{issueNumber:7,confirmed:true,note:"Reviewed again"});
  assert.equal((await db.select().from(issuePRReviews))[0].fingerprint, (await db.select().from(prEvidence))[0].fingerprint);
  await db.delete(repos).where(eq(repos.id,repo.id));
  assert.equal((await db.select().from(prEvidence)).length,0);
  assert.equal((await db.select().from(issuePRReviews)).length,0);
});
