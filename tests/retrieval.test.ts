import assert from "node:assert/strict";
import { test } from "node:test";
import { issuePathReferences, matchPathReferences } from "../lib/mapping/path-references";
import { chunkLines } from "../lib/retrieval/chunk";

test("windows preserve exact lines, blank sections, CRLF and UTF-8 size caps", () => {
  const content = Array.from({ length: 190 }, (_, i) => `line ${i + 1}`).join("\n");
  const chunks = chunkLines(content);
  assert.deepEqual(chunks.map((c) => [c.lineStart, c.lineEnd]), [[1, 80], [81, 160], [161, 190]]);
  assert.equal(chunks.map((c) => c.content).join("\n"), content);
  assert.deepEqual(chunkLines("a\r\n\r\nb", 2, 3), [{ content: "\r\nb", lineStart: 2, lineEnd: 3 }]);
  assert.deepEqual(chunkLines("\n \n"), []);
  const long = `before\n${"界".repeat(3000)}\nafter`;
  assert.deepEqual(chunkLines(long).map((c) => [c.content, c.lineStart]), [["before", 1], ["after", 3]]);
});

// Query-time policy applies to existing chunks and must not depend on their
// original file classifier labeling an XML/HTML research capture as source.
import { classifyCorpus, diversifyResults, searchPolicy } from "../lib/retrieval/policy";
import { searchArguments } from "../lib/retrieval/cli";

test("corpus policy separates project evidence from references and generated artifacts", () => {
  for (const path of ["docs/research/kanjikana-sitemap.xml", "docs/archive/login.html", ".github/prompts/auth.md", "LICENSE.md", "COPYING", "fixtures/login.ts", "external/login.js"]) {
    assert.equal(classifyCorpus(path, "source"), "reference", path);
  }
  for (const path of ["public/app.min.js", "src/__generated__/auth.ts", "dist/auth.js", "src/api.generated.ts", "vendor/foo.js"]) {
    assert.equal(classifyCorpus(path, "source"), "generated", path);
  }
  assert.equal(classifyCorpus("public/sw.js", "source", "/* @generated */"), "generated");
  assert.equal(classifyCorpus("docs/auth.xml", "source"), "documentation");
  assert.equal(classifyCorpus("README.md", "doc"), "documentation");
  assert.equal(classifyCorpus("src/research/auth.ts", "source"), "application");
  assert.equal(classifyCorpus("src/auth.test.ts", "test"), "application");
  assert.equal(classifyCorpus("src/middleware.ts", "source"), "application");
  assert.throws(() => searchPolicy({ scope: "bad" as "all" }, 10), RangeError);
});

test("evidence diversification suppresses contained passages and caps distinct passages per file", () => {
  const evidence = (path: string, lineStart: number, lineEnd: number, content: string) => ({ path, revision: "abc", lineStart, lineEnd, content });
  const ranked = [evidence("auth.ts", 10, 20, "function login"), evidence("auth.ts", 1, 80, "source window"),
    evidence("auth.ts", 100, 110, "function logout"), evidence("auth.ts", 120, 130, "function verify"),
    evidence("docs/login.md", 1, 10, "login documentation"), evidence("other/auth.ts", 10, 20, "function login")];
  assert.deepEqual(diversifyResults(ranked, 10), [ranked[0], ranked[2], ranked[4], ranked[5]]);
  assert.deepEqual(diversifyResults(ranked, 3, false), ranked.slice(0, 3));
  assert.equal(diversifyResults([ranked[0], { ...ranked[0], lineStart: 90, lineEnd: 100, content: " function   login " }], 5).length, 1);
  assert.equal(diversifyResults([{ ...ranked[0], lineEnd: 10 }, { ...ranked[0], lineStart: 10, lineEnd: 10 }], 5).length, 1);
});

test("CLI keeps project filtering by default and exposes raw baseline explicitly", () => {
  assert.deepEqual(searchArguments(["19", "how does login work"]).options, { scope: "project", deduplicate: true });
  assert.deepEqual(searchArguments(["19", "login", "--all"]).options, { scope: "all", deduplicate: true });
  assert.deepEqual(searchArguments(["19", "login", "--raw"]).options, { scope: "all", deduplicate: false });
  assert.equal(searchArguments(["19", "how", "does", "login", "work"]).query, "how does login work");
});
test("issue file references retain mention order and resolve only unambiguous current paths", () => {
  const references = issuePathReferences({
    title: "Check `src/worker.ts:31` and guide.md.",
    body: [
      "https://github.com/example/project/blob/release/next/config.json#L4",
      "https://github.com/other/project/blob/main/missing.ts",
      "https://example.com/src/external.ts",
      "../parent.ts",
      "./root.ts",
      "README.md",
    ].join(" "),
  }, { owner: "Example", name: "Project", defaultBranch: "release/next" });
  assert.deepEqual(references, ["src/worker.ts", "guide.md", "./config.json", "./root.ts", "README.md"]);
  assert.deepEqual([...matchPathReferences(references, [
    "src/worker.ts", "docs/guide.md", "examples/guide.md", "config.json", "other/config.json", "nested/root.ts", "README.md",
  ])], [["src/worker.ts", "src/worker.ts"], ["config.json", "./config.json"], ["README.md", "README.md"]]);
});

test("issue file references use nearby directories and same-named documentation sites", () => {
  const references = issuePathReferences({
    title: "`index.d.ts` file within example.org/types/runtime.",
    body: "See https://example.org/en/guide.html#setup and https://elsewhere.org/something.html. Ignore https://example.org/%00.html.",
  }, { owner: "example", name: "example.org", defaultBranch: null });
  assert.deepEqual(references, ["./types/runtime/index.d.ts", "index.d.ts", "./en/guide.md"]);
  assert.deepEqual([...matchPathReferences(references, ["types/runtime/index.d.ts", "index.d.ts", "en/guide.md"])], [
    ["types/runtime/index.d.ts", "./types/runtime/index.d.ts"], ["en/guide.md", "./en/guide.md"],
  ]);
});
