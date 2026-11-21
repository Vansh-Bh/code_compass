import assert from "node:assert/strict";
import { test } from "node:test";
import { parseIssuePage } from "../lib/issues/types";
import { scoreDifficulty } from "../lib/scoring/difficulty";
import { issueRefreshRequest } from "../lib/issues/request";

const issue = { number: 1, title: "Fix", body: null, state: "OPEN", labels: [{ name: "bug" }] };
const page = { issues: [issue], totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null } };

test("refresh keeps the stable repository ID and supports cached button props", () => {
  assert.deepEqual(issueRefreshRequest({ repoId: 19 }, {}), { repoId: 19 });
  assert.deepEqual(issueRefreshRequest({ repoId: 19, owner: "Lingdojo", name: "kana-dojo" }, { owner: "lingdojo", name: "kana-dojo" }), { repoId: 19 });
  assert.deepEqual(issueRefreshRequest({}, { owner: " Lingdojo ", name: " kana-dojo " }), { owner: "lingdojo", name: "kana-dojo" });
  assert.deepEqual(issueRefreshRequest({ owner: "ExpressJS", name: "serve-static" }, {}), { owner: "expressjs", name: "serve-static" });
});

test("refresh uses the current route when navigating and rejects missing identities before fetching", () => {
  assert.deepEqual(issueRefreshRequest({ repoId: 19, owner: "lingdojo", name: "kana-dojo" }, { owner: "expressjs", name: "serve-static" }), { owner: "expressjs", name: "serve-static" });
  assert.deepEqual(issueRefreshRequest({ repoId: -1 }, { owner: "expressjs", name: "serve-static" }), { owner: "expressjs", name: "serve-static" });
  for (const params of [{}, { owner: "expressjs" }, { owner: "expressjs", name: "../bad" }, { owner: ["expressjs"], name: "serve-static" }]) {
    assert.throws(() => issueRefreshRequest({}, params), /Reload the repository page/);
  }
});

test("issue adapter normalizes case/labels and preserves cursor information", () => {
  const normalized = parseIssuePage({ ...page, issues: [{ ...issue, labels: { nodes: [{ name: "docs" }] } }], pageInfo: { hasNextPage: true, endCursor: "next" } });
  assert.equal(normalized.issues[0].state, "open");
  assert.deepEqual(normalized.issues[0].labels, [{ name: "docs" }]);
  assert.equal(normalized.pageInfo.endCursor, "next");
  assert.deepEqual(parseIssuePage({ ...page, issues: [{ ...issue, labels: ["bug"] }] }).issues[0].labels, [{ name: "bug" }]);
  assert.equal(parseIssuePage({ ...page, issues: [{ ...issue, body: undefined }] }).issues[0].body, "");
});

test("malformed issues/pagination fail rather than look like an empty snapshot", () => {
  for (const value of [{}, { ...page, pageInfo: null }, { ...page, pageInfo: { hasNextPage: true, endCursor: null } },
    { ...page, issues: [{ ...issue, number: -1 }] }, { ...page, issues: [{ ...issue, labels: [23] }] },
    { ...page, issues: [{ ...issue, body: {} }] }, { ...page, totalCount: 0 }]) assert.throws(() => parseIssuePage(value));
});

test("scoring is deterministic, bounded and explains every heuristic", () => {
  const weak = scoreDifficulty({ body: null, labels: [] });
  assert.equal(weak.clarityScore, 0); assert.equal(weak.difficultyScore, 60);
  assert.equal(weak.signals.confidence, "low");
  const input = { body: "Steps to reproduce: expected success, actual failure. Update src/a.ts and src/b.ts and src/c.ts and src/d.ts. " + "context ".repeat(20), labels: [{ name: "GOOD FIRST ISSUE" }, { name: "documentation" }] };
  const result = scoreDifficulty(input);
  assert.equal(result.clarityScore, 100); assert.equal(result.difficultyScore, 35);
  assert.equal(result.signals.referencedFiles.length, 4);
  assert.deepEqual(scoreDifficulty(input), result);
  assert(scoreDifficulty({ ...input, labels: [{ name: "hard" }] }).difficultyScore > result.difficultyScore);
});

test("PR evidence collects complete pages and preserves renamed paths and explicit references", async () => {
  const { collectPREvidence } = await import("../lib/issues/pr-evidence");
  const meta = { number: 12, title: "Fix", body: "Fixes #7; see other/repo#8 and https://github.com/org/project/issues/9", state: "closed", merged: true, changed_files: 101, head: { sha: "a".repeat(40) }, base: { sha: "b".repeat(40) } };
  const source = { async readPullRequest(_o: string, _r: string, _n: number, method: string, page = 1) {
    return method === "get" ? meta : Array.from({length: page === 1 ? 100 : 1}, (_, i) => ({filename: `src/${(page-1)*100+i}.ts`, previous_filename: "old.ts", status: "renamed", additions: 1}));
  }};
  const report = await collectPREvidence(source, "Org", "Project", 12);
  assert.equal(report.changedFileCount, 101); assert.equal(report.files[0].previousPath, "old.ts");
  assert.deepEqual(report.mentionedIssueUrls, ["https://github.com/org/project/issues/7", "https://github.com/other/repo/issues/8", "https://github.com/org/project/issues/9"]);
  assert.equal(report.merged, true); assert.equal(report.files[0].deletions, 0);
});

test("PR evidence rejects partial lists, duplicate files and changing revisions", async () => {
  const { collectPREvidence } = await import("../lib/issues/pr-evidence");
  const meta = {number: 1, title: "Fix", body: null, merged: false, state: "open", changed_files: 2, head: {sha: "a".repeat(40)}, base: {sha: "b".repeat(40)}};
  const file = {filename: "a.ts", status: "modified", additions: 1, deletions: 0};
  for (const files of [[], [file], [file, file]]) {
    await assert.rejects(collectPREvidence({async readPullRequest(_o,_r,_n,method){return method === "get" ? meta : files;}}, "org", "repo", 1));
  }
  let reads = 0;
  await assert.rejects(collectPREvidence({async readPullRequest(_o,_r,_n,method){return method === "get" ? {...meta, changed_files: 0, title: String(++reads)} : [];}}, "org", "repo", 1), /changed while/);
});
