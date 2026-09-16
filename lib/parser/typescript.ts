import path from "node:path";
import { promises as fs } from "node:fs";
import { Parser, Language, Query, type Node as SyntaxNode } from "web-tree-sitter";
import type { SymbolType } from "@/lib/db/schema";

/**
 * TypeScript/JavaScript symbol extraction via Tree-sitter WASM.
 *
 * Grammars come from `tree-sitter-wasms` (prebuilt `dylink`-v1 binaries) and are
 * loaded with web-tree-sitter 0.25.x — that's the pairing that works. The
 * runtime and grammar `.wasm` files are read via `fs` at runtime (never
 * `import`ed), so Turbopack never bundles them.
 *
 * Paths resolve from `process.cwd()` (project root under `next dev`/`start`).
 * A future standalone/serverless deploy needs outputFileTracingIncludes for
 * these assets; a monorepo needs `createRequire`-based resolution.
 */

export type GrammarKind = "typescript" | "tsx" | "javascript";

export interface ParsedSymbol {
  name: string;
  type: SymbolType;
  /** 1-based, inclusive start line. */
  lineStart: number;
  /** 1-based, inclusive end line. */
  lineEnd: number;
  language: GrammarKind;
}

const GRAMMAR_FILES: Record<GrammarKind, string> = {
  typescript: "tree-sitter-typescript.wasm",
  tsx: "tree-sitter-tsx.wasm",
  javascript: "tree-sitter-javascript.wasm",
};

const EXT_TO_GRAMMAR: Record<string, GrammarKind> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
};

export function detectLanguage(filePath: string): GrammarKind | null {
  return EXT_TO_GRAMMAR[path.extname(filePath).toLowerCase()] ?? null;
}

const NODE_MODULES = path.join(process.cwd(), "node_modules");
// web-tree-sitter 0.25.x ships its runtime as `tree-sitter.wasm`.
const RUNTIME_WASM = path.join(NODE_MODULES, "web-tree-sitter", "tree-sitter.wasm");
const GRAMMAR_DIR = path.join(NODE_MODULES, "tree-sitter-wasms", "out");
const QUERY_DIR = path.join(process.cwd(), "lib", "parser", "queries");
const SCM_BASE = path.join(QUERY_DIR, "symbols.base.scm");
const SCM_TS_EXTRA = path.join(QUERY_DIR, "symbols.typescript.scm");

/** Tree-sitter node type → symbol type. `variable_declarator` is the
 *  `const foo = () => {}` / `const foo = function(){}` case (arrow rule in the
 *  query; the declarator's value node is what the rule anchors). */
const NODE_TYPE_TO_SYMBOL: Record<string, SymbolType> = {
  function_declaration: "function",
  generator_function_declaration: "function",
  class_declaration: "class",
  method_definition: "method",
  method_signature: "method",
  abstract_method_signature: "method",
  interface_declaration: "interface",
  variable_declarator: "function",
  import_statement: "import",
};

interface ParserRuntime {
  parsers: Record<GrammarKind, Parser>;
  queries: Record<GrammarKind, Query>;
}

let runtime: ParserRuntime | null = null;
let initPromise: Promise<void> | null = null;

/**
 * One-time async init: spin up the WASM runtime, load all three grammars, and
 * bind a Parser + Query per grammar. After this resolves, `parseSource` is
 * fully synchronous. Safe to call repeatedly (shared promise).
 */
export function initTreeSitter(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await Parser.init({ locateFile: () => RUNTIME_WASM });
      const base = await fs.readFile(SCM_BASE, "utf8");
      const tsExtra = await fs.readFile(SCM_TS_EXTRA, "utf8");
      const parsers = {} as Record<GrammarKind, Parser>;
      const queries = {} as Record<GrammarKind, Query>;
      for (const kind of ["typescript", "tsx", "javascript"] as const) {
        const lang = await Language.load(
          await fs.readFile(path.join(GRAMMAR_DIR, GRAMMAR_FILES[kind]))
        );
        const parser = new Parser();
        parser.setLanguage(lang);
        parsers[kind] = parser;
        // TS-only node types must never reach the JS grammar's Query.
        queries[kind] = new Query(
          lang,
          kind === "javascript" ? base : `${base}\n${tsExtra}`
        );
      }
      runtime = { parsers, queries };
    })().catch((err) => {
      initPromise = null; // allow a later retry
      throw err;
    });
  }
  return initPromise;
}

/** Extract symbols from a source string for a given grammar. Requires
 *  `initTreeSitter()` to have resolved first (see pipeline). */
export function parseSource(source: string, kind: GrammarKind): ParsedSymbol[] {
  if (!runtime) {
    throw new Error("Call initTreeSitter() before parseSource()");
  }
  const tree = runtime.parsers[kind].parse(source);
  if (!tree) return [];

  const out: ParsedSymbol[] = [];
  for (const match of runtime.queries[kind].matches(tree.rootNode)) {
    let symbolNode: SyntaxNode | null = null;
    let nameNode: SyntaxNode | null = null;
    for (const capture of match.captures) {
      if (capture.name === "symbol") symbolNode = capture.node;
      else if (capture.name === "name") nameNode = capture.node;
    }
    if (!symbolNode || !nameNode) continue;

    const type = NODE_TYPE_TO_SYMBOL[symbolNode.type];
    if (!type) continue;

    let name = nameNode.text;
    if (!name) continue;
    // import_statement's `name` is the module specifier string; drop the quotes.
    if (type === "import" && /^["'`]/.test(name)) name = name.slice(1, -1);

    out.push({
      name,
      type,
      lineStart: symbolNode.startPosition.row + 1,
      lineEnd: symbolNode.endPosition.row + 1,
      language: kind,
    });
  }
  return out;
}