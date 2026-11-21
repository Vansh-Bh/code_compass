import assert from "node:assert/strict";
import { before, test } from "node:test";
import { initTreeSitter, parseSource, detectLanguage, type GrammarKind } from "../lib/parser/typescript";
import { buildFileIndex, resolveGraph, resolveModuleFileId, type SymbolIdRow } from "../lib/graph/resolve";

before(initTreeSitter);

function graph(sources: Record<string, string>, grammar: GrammarKind = "typescript") {
  const pathToFileId = new Map(Object.keys(sources).map((path, i) => [path, i + 1]));
  const byFile = new Map<number, ReturnType<typeof buildFileIndex>>();
  const rawByFile = new Map<number, ReturnType<typeof parseSource>["edges"]>();
  const symbols = new Map<number, SymbolIdRow & { path: string }>();
  let id = 0;
  for (const [path, source] of Object.entries(sources)) {
    const parsed = parseSource(source, grammar);
    const rows = parsed.symbols.map((s) => ({ ...s, id: ++id }));
    rows.forEach((s) => symbols.set(s.id, { ...s, path }));
    const fileId = pathToFileId.get(path)!;
    byFile.set(fileId, buildFileIndex({ path, classification: path.includes(".test.") ? "test" : "source", symbols: rows,
      importEdges: parsed.edges.filter((e) => e.kind === "import") }));
    rawByFile.set(fileId, parsed.edges);
  }
  const edges = resolveGraph({ byFile, pathToFileId }, rawByFile);
  const labels = edges.map((e) => `${symbols.get(e.fromSymbolId)!.path}:${symbols.get(e.fromSymbolId)!.name} ${e.edgeType} ${symbols.get(e.toSymbolId)!.path}:${symbols.get(e.toSymbolId)!.name}`);
  return { edges, labels, symbols, byFile, rawByFile, pathToFileId };
}

for (const kind of ["typescript", "tsx", "javascript"] as const) {
  test(`${kind}: aliases, defaults, namespaces and local export aliases resolve`, () => {
    const { labels } = graph({
      "main.ts": 'import renamed, { publicName as alias } from "./util";\nimport * as ns from "./util";\nfunction run(){ renamed(); alias(); ns.publicName(); }',
      "util.ts": 'export default function original() {}\nconst helper = function() {};\nexport { helper as publicName };',
    }, kind);
    assert(labels.includes("main.ts:run calls util.ts:original"));
    assert(labels.includes("main.ts:run calls util.ts:helper"));
    assert.equal(labels.filter((s) => s.includes(" calls ")).length, 2);
    assert.equal(labels.filter((s) => s.includes(" imports ")).length, 3);
  });

  test(`${kind}: function expressions and anonymous defaults keep exact ranges`, () => {
    const parsed = parseSource('\nexport default function() {\n return 1;\n}\nconst fn = function() {};\nconst gen = function*() {};', kind);
    assert.deepEqual(parsed.symbols.map((s) => [s.name, s.lineStart, s.lineEnd]).sort(), [["default", 2, 4], ["fn", 5, 5], ["gen", 6, 6]].sort());
    assert.deepEqual(parsed.symbols.find((s) => s.name === "default")!.exportedNames, ["default"]);
    assert.equal(parseSource("export default class {}", kind).symbols[0].type, "class");
    assert.equal(parseSource("export default () => {};", kind).symbols[0].name, "default");
  });
}

test("private/nested declarations, externals and default object methods are not guessed", () => {
  const { edges } = graph({
    "main.ts": 'import { hidden, nested } from "./util"; import obj from "./util"; import { x } from "external"; function run(){ hidden(); nested(); obj.hidden(); x(); }',
    "util.ts": 'function hidden() {} function container(){ function nested(){} } export default {};',
  });
  assert.deepEqual(edges, []);
});

test("named, default and star re-exports resolve to original declarations through cycles", () => {
  const { labels } = graph({
    "main.ts": 'import def, { run, shared, conflict, typeFn, wrapped } from "./barrel"; function entry(){ def(); run(); shared(); conflict(); typeFn(); wrapped(); }',
    "barrel.ts": 'export * from "./cycle"; export * from "./named"; export * from "./other"; export { run as default } from "./named"; export * as wrapped from "./named"; export type { typeFn } from "./leaf";',
    "cycle.ts": 'export * from "./barrel";',
    "named.ts": 'import { work as local } from "./leaf"; export { local as run }; export { shared, conflict } from "./leaf";',
    "other.ts": 'export { shared } from "./leaf"; export function conflict() {} export function wrapped() {}',
    "leaf.ts": 'export default function privateDefault(){} export function work(){} export function shared(){} export function conflict(){} export function typeFn(){}',
  });
  assert.deepEqual(labels.filter(label => label.includes(" calls ")).sort(), [
    "main.ts:entry calls leaf.ts:shared", "main.ts:entry calls leaf.ts:work",
  ]);
  assert(labels.includes("main.ts:./barrel imports leaf.ts:typeFn"));
});

test("explicit re-exports take precedence and export-star excludes default", () => {
  const { labels } = graph({
    "main.ts": 'import missing, { work } from "./barrel"; function entry(){ work(); missing(); }',
    "barrel.ts": 'export * from "./first"; export * from "./second"; export { work } from "./second";',
    "first.ts": 'export default function first(){} export function work(){}',
    "second.ts": 'export function work(){}',
  });
  assert.deepEqual(labels.filter(label => label.includes(" calls ")), ["main.ts:entry calls second.ts:work"]);
});

test("CommonJS bindings follow forwarded module values and named properties", () => {
  const { labels } = graph({
    "main.cjs": 'var create = require("./index"); const { extra: aliased, inline } = require("./index"); const direct = require("./index").named; function entry(){ create(); create.extra(); aliased(); inline(); direct(); create.discarded(); }',
    "index.cjs": 'module.exports = require("./impl"); exports.discarded = () => {};',
    "impl.cjs": 'function create(){} function extra(){} exports.discarded = () => {}; exports = module.exports = create; exports.extra = extra; module.exports.inline = () => {}; module.exports.named = require("./other").work;',
    "other.cjs": 'module.exports = { work() {} };',
  }, "javascript");
  assert.deepEqual(labels.filter(label => label.includes(" calls ")).sort(), [
    "main.cjs:entry calls impl.cjs:create", "main.cjs:entry calls impl.cjs:extra",
    "main.cjs:entry calls impl.cjs:inline", "main.cjs:entry calls other.cjs:work",
  ]);
});

test("CommonJS leaves dynamic modules, shadowed loader declarations and object exports uncalled", () => {
  const { labels } = graph({
    "main.cjs": 'const dynamic = require(path); const object = require("./util"); const overwritten = require("./wrapper"); function entry(){ dynamic.work(); object(); object.work(); overwritten.work(); }',
    "util.cjs": 'function work(){} module.exports = { work };',
    "wrapper.cjs": 'module.exports = require("./util"); module.exports.work = false;',
    "shadow.cjs": 'function require(){} const reference = require("./util"); function entry(){ reference.work(); }',
  }, "javascript");
  assert.deepEqual(labels.filter(label => label.includes(" calls ")), ["main.cjs:entry calls util.cjs:work"]);
});

test("source offsets distinguish same-line declarations, imports and class methods", () => {
  const { labels, edges } = graph({
    "main.ts": 'import { x } from "./util"; import { y } from "./util"; function first(){} function second(){ first(); x(); y(); } class C { a(){ this.b(); } b(){} }',
    "util.ts": 'export function x(){} export function y(){}',
  });
  assert(labels.includes("main.ts:second calls main.ts:first"));
  assert(labels.includes("main.ts:a calls main.ts:b"));
  const imports = edges.filter((e) => e.edgeType === "imports");
  assert.equal(new Set(imports.map((e) => e.fromSymbolId)).size, 2);
});

test("interfaces/classes resolve generic inheritance and imported heritage", () => {
  const { labels } = graph({
    "main.ts": 'import Parent, { I as Contract } from "./util"; import * as ns from "./util"; interface Child extends Contract<string> {} class C extends Parent<string> implements Contract<string> {} class D extends ns.Base {}',
    "util.ts": 'export interface I<T> {} export default class Parent<T> {} export class Base {}',
  });
  assert(labels.includes("main.ts:Child extends util.ts:I"));
  assert(labels.includes("main.ts:C extends util.ts:Parent"));
  assert(labels.includes("main.ts:C implements util.ts:I"));
  assert(labels.includes("main.ts:D extends util.ts:Base"));
});

test("default identifier exports resolve and type-only imports cannot create calls", () => {
  const { labels } = graph({
    "main.ts": 'import invoke from "./util"; import type { onlyType } from "./util"; function run(){ invoke(); onlyType(); }',
    "util.ts": 'const local = () => {}; export default local; export function onlyType() {}',
  });
  assert(labels.includes("main.ts:run calls util.ts:local"));
  assert(!labels.includes("main.ts:run calls util.ts:onlyType"));
});

test("test imports are associations; unused namespace members are not linked", () => {
  const { labels, edges } = graph({
    "main.test.ts": 'import { helper as alias } from "./util"; import * as ns from "./util"; alias(); ns.used();',
    "util.ts": 'export function helper(){} export function used(){} export function unused(){}',
  });
  assert.equal(labels.filter((s) => s.includes(" tested_by ")).length, 2);
  assert(!labels.some((s) => s.endsWith(":unused")));
  assert.equal(edges.length, 4); // top-level calls have no owning symbol
});

test("deduplicates edges and omits self edges", () => {
  const { labels } = graph({ "main.ts": "function a(){ b(); b(); a(); } function b(){}" });
  assert.deepEqual(labels, ["main.ts:a calls main.ts:b"]);
});

test("nested function lookup stays in its declaring block", () => {
  const { labels } = graph({
    "main.ts": "function outer(){ function inner(){} inner(); } function sibling(){ inner(); }",
  });
  assert.deepEqual(labels, ["main.ts:outer calls main.ts:inner"]);
});

test("namespace-qualified generic interface heritage keeps its qualifier", () => {
  const { labels } = graph({
    "main.ts": 'import * as ns from "./util"; interface C extends ns.I<string> {}',
    "util.ts": "export interface I<T> {}",
  });
  assert(labels.includes("main.ts:C extends util.ts:I"));
});

test("ambiguous overload declarations do not select an arbitrary export", () => {
  const { edges } = graph({
    "main.ts": 'import { fn } from "./util"; function run(){ fn(); }',
    "util.ts": 'export function fn() {} export function fn() {}',
  });
  assert.deepEqual(edges, []);
});

test("unexpected graph inconsistencies propagate", () => {
  const fixture = graph({ "main.ts": "function a(){ b(); } function b(){}" });
  fixture.byFile.clear();
  assert.throws(() => resolveGraph(fixture, fixture.rawByFile), /Missing graph index/);
});

test("relative/index paths cover all parser extensions and emitted JS mappings", () => {
  for (const ext of ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"]) {
    assert(detectLanguage(`util.${ext}`));
    assert.equal(resolveModuleFileId("src/main.ts", "./util", new Map([[`src/util.${ext}`, 1]])), 1);
    assert.equal(resolveModuleFileId("src/main.ts", "../util", new Map([[`util/index.${ext}`, 2]])), 2);
  }
  for (const [emitted, source] of [["js", "ts"], ["jsx", "tsx"], ["mjs", "mts"], ["cjs", "cts"]]) {
    assert.equal(resolveModuleFileId("main.ts", `./util.${emitted}`, new Map([[`util.${source}`, 3]])), 3);
  }
  assert.equal(resolveModuleFileId("main.ts", "./util.js", new Map([["util.js", 1], ["util.ts", 2]])), 1);
  assert.equal(resolveModuleFileId("main.ts", "./util.mjs", new Map([["util.cts", 2]])), undefined);
  assert.equal(resolveModuleFileId("main.ts", "package", new Map([["package.ts", 1]])), undefined);
  assert.equal(resolveModuleFileId("main.ts", "./util.test", new Map([["util.test.ts", 1]])), 1);
});
