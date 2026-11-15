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
