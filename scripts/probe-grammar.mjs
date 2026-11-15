/**
 * Dev probe: compile the edge .scm against each grammar and report which one
 * rejects it (tree-sitter Query compile errors are runtime-only, invisible to tsc).
 *
 *   node scripts/probe-grammar.mjs
 */
import { Query, Language, Parser } from "web-tree-sitter";
import { readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
await Parser.init({
  locateFile: () => path.join(ROOT, "node_modules/web-tree-sitter/tree-sitter.wasm"),
});

const kinds = {
  typescript: "tree-sitter-typescript.wasm",
  tsx: "tree-sitter-tsx.wasm",
  javascript: "tree-sitter-javascript.wasm",
};

const scm = await readFile(path.join(ROOT, "lib/parser/queries/edges.base.scm"), "utf8");

for (const [kind, wasm] of Object.entries(kinds)) {
  const lang = await Language.load(
    await readFile(path.join(ROOT, "node_modules/tree-sitter-wasms/out", wasm))
  );
  try {
    new Query(lang, scm);
    console.log(`${kind.padEnd(10)} OK`);
  } catch (err) {
    console.log(`${kind.padEnd(10)} FAIL — ${err.message}`);
  }
}