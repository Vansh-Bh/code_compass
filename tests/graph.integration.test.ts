import assert from "node:assert/strict";
import { after, before, beforeEach, test, mock } from "node:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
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

test("issue mapping ranks retrieval, graph and ancestor history evidence at one revision", async (t) => {
  const { rankFiles } = await import("../lib/mapping/rank-files");
  const { evaluateMapping } = await import("../lib/mapping/evaluate");
  const { collectPREvidence } = await import("../lib/issues/pr-evidence");
  const { issues } = await import("../lib/db/schema");
  const { scoreDifficulty } = await import("../lib/scoring/difficulty");
  const checkout = await fs.mkdtemp(path.join(tmp, "mapping-history-"));
  const git = async (...args: string[]) => (await promisify(execFile)("git", [
    "-C", checkout, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", ...args,
  ])).stdout.trim();
  const files = {
    "entry.ts": 'import { assist } from "./helper"; export function quartzroute(){ return assist(); }',
    "helper.ts": 'import { finish } from "./leaf"; export function assist(){ return finish(); }',
    "leaf.ts": "export function finish(){ return true; }",
    "prior.ts": "export function previous(){ return 1; }",
    "future.ts": "export function upcoming(){ return 2; }",
  };
  await git("init");
  await git("commit", "--allow-empty", "-m", "Start fixture");
  await fs.writeFile(path.join(checkout, "prior.ts"), files["prior.ts"]);
  await git("add", "prior.ts");
  await git("commit", "-m", "Quartzroute maintenance");
  const prior = await git("rev-parse", "HEAD");
  for (const [file, content] of Object.entries(files)) await fs.writeFile(path.join(checkout, file), content);
  await git("add", ".");
  await git("commit", "-m", "Base snapshot");
  revision = await git("rev-parse", "HEAD");
  await fs.appendFile(path.join(checkout, "future.ts"), "\n");
  await git("commit", "-am", "Quartzroute future fix");
  await archiveOf(files);
  const { repo, job } = await jobFor("mapping");
  assert(await runIngestion(job.id));
  const issue = { title: "Quartzroute", body: null };
  const ranking = await rankFiles(repo.id, issue, { checkout, expectedRevision: revision, limit: 5 });
  assert.deepEqual(ranking.retrievalBaseline, ["entry.ts"]);
  assert.deepEqual(ranking.files.map(file => file.path), ["entry.ts", "helper.ts", "leaf.ts", "prior.ts"]);
  assert.equal(ranking.files[0].components.retrieval, 1);
  assert.equal(ranking.files[1].graphHops, 1);
  assert.equal(ranking.files[2].graphHops, 2);
  assert.deepEqual(ranking.files[3].priorCommits, [prior]);
  assert.deepEqual((await rankFiles(repo.id, issue)).files.map(file => file.path), ["entry.ts", "helper.ts", "leaf.ts"]);
  const focus = await rankFiles(repo.id, { title: "quartzRoute", body: "assist finish" });
  assert.equal(focus.retrievalBaseline[0], "entry.ts");
  await assert.rejects(rankFiles(repo.id, issue, { expectedRevision: "b".repeat(40) }), /Expected ingested revision/);

  const fixed = await collectPREvidence({
    async readPullRequest(_owner, _repo, number, method) {
      return method === "get" ? { number, title: "Fix", body: "", state: "closed", merged: true, changed_files: 2,
        head: { sha: await git("rev-parse", "HEAD") }, base: { sha: revision } }
        : [{ filename: "helper.ts", status: "modified" }, { filename: "new.ts", status: "added" }];
    },
  }, owner, repo.name, 1);
  const evaluation = await evaluateMapping(ranking, fixed, 5);
  assert.deepEqual(evaluation.relevant, ["helper.ts"]);
  assert.deepEqual(evaluation.unavailable, ["new.ts"]);
  assert.deepEqual(evaluation.metrics, {
    ranked: { recall: 1, reciprocalRank: 0.5, precision: 0.2 },
    retrievalOnly: { recall: 0, reciprocalRank: 0, precision: 0 },
  });
  await assert.rejects(evaluateMapping(ranking, fixed, 5, ["new.ts"]), /pre-fix changes/);
  const reviewed = await evaluateMapping(ranking, {
    ...fixed, changedFileCount: fixed.changedFileCount + 1,
    files: [...fixed.files, { path: "unindexed.ts", previousPath: null, status: "modified", additions: 1, deletions: 0 }],
  }, 5, ["helper.ts", "unindexed.ts"]);
  assert.deepEqual(reviewed.relevant, ["helper.ts", "unindexed.ts"]);
  assert.deepEqual(reviewed.unavailable, ["unindexed.ts"]);
  assert.equal(reviewed.metrics?.ranked.recall, 0.5);

  await db.insert(issues).values({ ...issue, repoId: repo.id, number: 101, labels: [], state: "open",
    ...scoreDifficulty({ body: null, labels: [] }), fetchedAt: new Date() });
  const { stdout } = await promisify(execFile)(process.execPath, [
    "--import", "./scripts/node-register.mjs", "scripts/map-issue.ts", String(repo.id), "101",
    "--checkout", checkout, "--limit", "5",
  ]);
  assert.deepEqual(JSON.parse(stdout), ranking);

  const { embeddingConfig } = await import("../lib/embeddings/provider");
  const { indexEmbeddings } = await import("../lib/embeddings/index");
  await assert.rejects(rankFiles(repo.id, issue, { semantic: true }), /Embeddings incomplete/);
  const config = embeddingConfig();
  const vector = Array.from({ length: config.dimensions }, (_, index) => Number(index === 0));
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const request = JSON.parse(String(options.body));
    return Response.json({ embeddings: request.input.map(() => vector), prompt_eval_count: 1 });
  });
  await indexEmbeddings(repo.id, config);
  const semantic = await rankFiles(repo.id, issue, { semantic: true });
  assert.equal(semantic.method, "semantic");
  assert.equal(semantic.files[0].components.retrieval, 1);
});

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

test("mapping uses exact issue file references and follows persisted CommonJS and re-export edges", async () => {
  const { rankFiles } = await import("../lib/mapping/rank-files");
  await archiveOf({
    "src/start.cjs": 'const { invoke } = require("./barrel"); function entry(){ invoke(); }',
    "src/barrel.ts": 'export { finish as invoke } from "./impl";',
    "src/impl.ts": 'export function finish(){}',
    "docs/guide.md": "Setup overview",
    "examples/guide.md": "Example overview",
    "docs/archive/obsolete.md": "Old overview",
  });
  const { repo, job } = await jobFor("path-references");
  assert(await runIngestion(job.id));
  const issue = { title: "See `src/start.cjs:1` and docs/guide.md.", body: "Also docs/archive/obsolete.md" };
  const ranking = await rankFiles(repo.id, issue);
  assert.deepEqual(ranking.retrievalBaseline, ["src/start.cjs", "docs/guide.md"]);
  assert.deepEqual(ranking.files.map(file => [file.path, file.pathReference, file.graphHops]), [
    ["src/start.cjs", "src/start.cjs", null], ["docs/guide.md", "docs/guide.md", null],
    ["src/impl.ts", null, 1],
  ]);
  assert.equal(ranking.files[1].evidence, null);
  assert.deepEqual((await rankFiles(repo.id, { title: "guide.md", body: null })).files, []);
});

test("local sessions rotate and expire, and profiles and contributions stay scoped to their accounts", async () => {
  const { randomUUID } = await import("node:crypto");
  const { issues, userSessions, users } = await import("../lib/db/schema");
  const { authenticateAccount, createSession, registerAccount, revokeSession, sessionUser } = await import("../lib/auth/identity");
  const { listContributions, removeContribution, trackedIssueStatus, trackIssue, updateContribution } =
    await import("../lib/contributions/contributions");
  const { loadProfile, removeProfile, saveProfile } = await import("../lib/profile/profile");
  const { scoreDifficulty } = await import("../lib/scoring/difficulty");
  const username = `progress-${randomUUID().slice(0, 8)}`;
  const password = "test credentials only";
  const first = await registerAccount(username.toUpperCase(), password);
  assert(first);
  try {
    const second = await registerAccount(`${username}-other`, password);
    assert(second);
    try {
      assert.equal(first.username, username);
      assert.equal(await registerAccount(username, password), undefined);
      assert.equal(await authenticateAccount(username, "incorrect credentials"), undefined);
      assert.deepEqual(await authenticateAccount(username.toUpperCase(), password), first);

      const original = await createSession(first.id);
      assert.deepEqual(await sessionUser(original.token), first);
      const [stored] = await db.select().from(userSessions).where(eq(userSessions.userId, first.id));
      assert.notEqual(stored.tokenHash, original.token);
      assert.equal(await sessionUser(stored.tokenHash), undefined);
      const rotated = await createSession(second.id, original.token);
      assert.equal(await sessionUser(original.token), undefined);
      assert.deepEqual(await sessionUser(rotated.token), second);
      await revokeSession(rotated.token);
      assert.equal(await sessionUser(rotated.token), undefined);
      const expiring = await createSession(first.id);
      await db.update(userSessions).set({ expiresAt: new Date(0) }).where(eq(userSessions.userId, first.id));
      assert.equal(await sessionUser(expiring.token), undefined);

      const profile = { languages: ["TypeScript"], backendLevel: 2, gitLevel: 1, openSourceLevel: 3 } as const;
      const skills = { ...profile, languages: [...profile.languages] };
      await saveProfile(first.id, skills);
      assert.deepEqual(await loadProfile(first.id), skills);
      assert.equal(await loadProfile(second.id), undefined);
      await saveProfile(second.id, { ...skills, languages: ["Go"], backendLevel: 0 });
      assert.deepEqual((await loadProfile(first.id))?.languages, ["TypeScript"]);
      await removeProfile(first.id);
      assert.deepEqual((await loadProfile(second.id))?.languages, ["Go"]);

      const { repo } = await jobFor("contribution-progress");
      const [issue] = await db.insert(issues).values({
        repoId: repo.id, number: 17, title: "A tracked issue", body: null, labels: [], state: "open",
        fetchedAt: new Date(), ...scoreDifficulty({ body: null, labels: [] }),
      }).returning();
      assert.deepEqual(await Promise.all([trackIssue(first.id, issue.id), trackIssue(first.id, issue.id)]), [true, true]);
      const [entry] = await listContributions(first.id);
      assert.equal((await listContributions(first.id)).length, 1);
      assert.equal(entry.status, "bookmarked");
      assert.deepEqual(await listContributions(second.id), []);
      const changes = { status: "in_progress" as const, notes: "My private notes" };
      assert.equal(await updateContribution(second.id, entry.id, entry.version, changes), false);
      assert.equal(await removeContribution(second.id, entry.id, entry.version), false);
      assert.equal(await updateContribution(first.id, entry.id, entry.version, changes), true);
      assert.equal(await updateContribution(first.id, entry.id, entry.version, { ...changes, notes: "stale" }), false);
      assert.equal(await trackIssue(first.id, issue.id), true);
      assert.equal(await trackedIssueStatus(first.id, repo.id, issue.number), "in_progress");
      assert.equal(await trackIssue(second.id, issue.id), true);
      assert.equal((await listContributions(second.id))[0].notes, "");

      await db.delete(issues).where(eq(issues.id, issue.id));
      const [archived] = await listContributions(first.id);
      assert.equal(archived.cachedIssueId, null);
      assert.equal(archived.title, issue.title);
      assert.equal(archived.notes, changes.notes);
      assert.equal(await removeContribution(first.id, entry.id, entry.version), false);
      assert.equal(await removeContribution(first.id, archived.id, archived.version), true);
      assert.equal((await listContributions(second.id)).length, 1);
    } finally {
      await db.delete(users).where(eq(users.id, second.id));
    }
  } finally {
    await db.delete(users).where(eq(users.id, first.id));
  }
});

test("issue explanations validate and cache evidence by revision and issue text, with repository-scoped chat and symbol reads", async t => {
  const { explanations, issues } = await import("../lib/db/schema");
  const { scoreDifficulty } = await import("../lib/scoring/difficulty");
  const { GET } = await import("../app/api/issues/[id]/explain/route");
  const { POST } = await import("../app/api/chat/route");
  const { loadSymbol } = await import("../lib/graph/symbol-detail");
  const { readNdjson } = await import("../lib/understanding/ndjson");
  const files = {
    "src/worker.ts": 'import { processJob } from "./queue";\nexport function worker(){ return processJob(); }',
    "src/queue.ts": 'export function processJob(){ return "processed"; }',
    "src/queue.test.ts": 'import { processJob } from "./queue";\nprocessJob();',
  };
  await archiveOf(files);
  const { repo, job } = await jobFor("understand");
  assert(await runIngestion(job.id));
  const [issue] = await db.insert(issues).values({
    repoId: repo.id, number: 42, title: "processJob in src/queue.ts", body: "Explain the queue result.",
    labels: [], state: "open", ...scoreDifficulty({ body: null, labels: [] }), fetchedAt: new Date(),
  }).returning();
  const [queue] = await db.select().from(symbols).where(and(eq(symbols.repoId, repo.id), eq(symbols.name, "processJob")));
  const detail = await loadSymbol(repo.id, queue.id);
  assert(detail);
  assert.equal(detail.code?.lineStart, 1);
  assert(detail.neighbors.some(row => row.edgeType === "calls" && row.direction === "in" && row.name === "worker"));
  assert(detail.neighbors.some(row => row.edgeType === "tested_by" && row.direction === "in" && row.path.endsWith(".test.ts")));
  const { repo: other } = await jobFor("other-snapshot");
  assert.equal(await loadSymbol(other.id, queue.id), undefined);

  let modelCalls = 0;
  let invalid = false;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith("/api/chat")) return originalFetch(input, init);
    modelCalls++;
    const body = JSON.parse(String(init?.body));
    const supplied = JSON.parse(body.messages[1].content).evidence;
    const source = supplied.find((item: { kind: string; path: string }) => item.kind === "source" && item.path === "src/queue.ts");
    assert(source);
    const sections = body.format.properties.claims.items.properties.section.enum;
    const claim = { section: sections.includes("answer") ? "answer" : "start", text: "Inspect the processJob return value.",
      citations: [invalid ? "fabricated" : source.id] };
    return new Response(JSON.stringify({ message: { content: JSON.stringify({ claims: [claim] }) }, done: true }) + "\n");
  });
  const explain = () => GET(new Request("http://localhost/api/issues/1/explain"), { params: Promise.resolve({ id: String(issue.id) }) });
  const [first, second] = await Promise.all([explain(), explain()]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const explained = await first.json();
  assert.deepEqual(await second.json(), explained);
  assert.equal(explained.revision, revision);
  assert(explained.evidence.some((item: { kind: string }) => item.kind === "relationship"));
  assert.equal(modelCalls, 1);
  assert.deepEqual(await (await explain()).json(), explained);
  assert.equal(modelCalls, 1);

  await db.update(issues).set({ body: "Check the updated queue result." }).where(eq(issues.id, issue.id));
  invalid = true;
  assert.equal((await explain()).status, 502);
  assert.equal((await db.select().from(explanations).where(eq(explanations.issueId, issue.id))).length, 1);
  invalid = false;
  assert.equal((await explain()).status, 200);
  assert.equal(modelCalls, 3);

  const ask = (repoId: number, question: string) => POST(new Request("http://localhost/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repoId, question }),
  }));
  assert.equal((await ask(other.id, "What does processJob return?")).status, 409);
  const noEvidence = await ask(repo.id, "xyzzyundefinedtopic");
  assert.deepEqual((await Array.fromAsync(readNdjson(noEvidence.body!, 128 * 1024))).map(event => (event as { type: string }).type),
    ["context", "done"]);
  const chat = await ask(repo.id, "What does processJob return?");
  assert.equal(chat.status, 200);
  assert.match(chat.headers.get("content-type") ?? "", /ndjson/);
  const events = await Array.fromAsync(readNdjson(chat.body!, 128 * 1024));
  assert.deepEqual(events.map(event => (event as { type: string }).type), ["context", "claim", "done"]);
  assert.equal(modelCalls, 4);
  invalid = true;
  const rejected = await ask(repo.id, "What does processJob return?");
  assert.deepEqual((await Array.fromAsync(readNdjson(rejected.body!, 128 * 1024))).map(event => (event as { type: string }).type),
    ["context", "error"]);
  invalid = false;

  revision = "e".repeat(40);
  const [reingest] = await db.insert(jobs).values({ repoId: repo.id }).returning();
  assert(await runIngestion(reingest.id));
  assert.equal((await (await explain()).json()).revision, revision);
  assert.equal(modelCalls, 6);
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
    assert.deepEqual(rows.rows.map((r) => r.name), ["0001_retrieval.sql", "0002_embeddings.sql", "0003_issues.sql",
      "0004_pr_evidence.sql", "0005_explanations.sql", "0006_contributors.sql"]);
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

test("editing and retracting a retained issue's PR review preserves evidence and rejects stale forms", async () => {
  const { editPRReview } = await import("../lib/issues/edit-pr-review");
  const { savePREvidence } = await import("../lib/issues/save-pr-evidence");
  const { issues, prEvidence, issuePRReviews } = await import("../lib/db/schema");
  const { scoreDifficulty } = await import("../lib/scoring/difficulty");
  const { repo } = await jobFor("pr-review-edit");
  const [issue, otherIssue] = await db.insert(issues).values([7, 8].map(number => ({
    repoId: repo.id, number, title: `Issue ${number}`, body: null, labels: [],
    state: "not_open" as const, ...scoreDifficulty({ body: null, labels: [] }), fetchedAt: new Date(),
  }))).returning();
  let title = "Reviewed";
  const source = {
    async readPullRequest(_owner: string, _repo: string, number: number, method: string) {
      return method === "get" ? {
        number, title, body: "", merged: true, state: "closed", changed_files: 1,
        head: { sha: "a".repeat(40) }, base: { sha: "b".repeat(40) },
      } : [{ filename: "src/fix.ts", status: "modified", additions: 1 }];
    },
  };
  await savePREvidence(source, owner, repo.name, 12, { issueNumber: 7, confirmed: true, note: "Reviewed diff" });
  await savePREvidence(source, owner, repo.name, 12, { issueNumber: 8, confirmed: true, note: "Other association" });
  title = "Latest evidence";
  await savePREvidence(source, owner, repo.name, 12);
  const findReview = async (issueId = issue.id) =>
    (await db.select().from(issuePRReviews).where(eq(issuePRReviews.issueId, issueId)))[0];
  const original = await findReview();
  const [latest] = await db.select().from(prEvidence).where(eq(prEvidence.repoId, repo.id));
  const target = { ...original, repoId: repo.id };
  assert.notEqual(original.fingerprint, latest.fingerprint);
  for (const note of ["   ", "x".repeat(2001)]) {
    assert.match((await editPRReview(target, { type: "edit", note }))!, /1–2,000/);
  }
  assert.match((await editPRReview({ ...target, repoId: repo.id + 1 }, { type: "retract" }))!, /changed or was retracted/);
  assert.deepEqual(await findReview(), original);

  const results = await Promise.all([
    editPRReview(target, { type: "edit", note: " First edit " }),
    editPRReview(target, { type: "edit", note: " Second edit " }),
  ]);
  const savedIndex = results.indexOf(null);
  assert.notEqual(savedIndex, -1);
  assert.match(results[1 - savedIndex]!, /changed or was retracted/);
  const edited = await findReview();
  assert.deepEqual(edited, { ...original, note: savedIndex === 0 ? "First edit" : "Second edit" });
  assert.match((await editPRReview(target, { type: "retract" }))!, /changed or was retracted/);

  const editedTarget = { ...edited, repoId: repo.id };
  assert.equal(await editPRReview(editedTarget, { type: "retract" }), null);
  assert.equal(await findReview(), undefined);
  assert.equal((await findReview(otherIssue.id)).note, "Other association");
  assert.deepEqual((await db.select().from(prEvidence).where(eq(prEvidence.repoId, repo.id)))[0], latest);
});
