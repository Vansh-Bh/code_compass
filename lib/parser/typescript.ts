import path from "node:path";
import { promises as fs } from "node:fs";
import { Parser, Language, Query, type Node as SyntaxNode } from "web-tree-sitter";
import type { SymbolType } from "@/lib/db/schema";

/**
 * TypeScript/JavaScript symbol + edge extraction via Tree-sitter WASM.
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
  /** Ephemeral Tree-sitter offsets; never persisted in the symbols table. */
  startIndex: number;
  endIndex: number;
  scopeStartIndex: number;
  scopeEndIndex: number;
  topLevel: boolean;
  exportedNames: string[];
}

/** A raw, unresolved relationship found in one file. Resolution to real
 *  symbol ids happens in lib/graph/resolve.ts, after symbols are inserted. */
export type RawEdgeKind = "call" | "member_call" | "extends" | "implements" | "import";

export interface RawEdge {
  kind: RawEdgeKind;
  /** Called / extended / implemented name, or the imported export name. */
  name: string;
  /** member_call only: the receiver (`this`, `super`, an import binding…). */
  object?: string;
  /** import only: module specifier as written (quotes stripped). */
  module?: string;
  localName?: string;
  importKind?: "named" | "default" | "namespace";
  typeOnly?: boolean;
  /** 1-based diagnostic line; index is used for precise symbol containment. */
  line: number;
  index: number;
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
// Calls share JS and TS node types. Imports and heritage are walked to
// retain binding information and account for differences between grammars.
const SCM_EDGES = path.join(QUERY_DIR, "edges.base.scm");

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
  edgeQueries: Record<GrammarKind, Query>;
}

let runtime: ParserRuntime | null = null;
let initPromise: Promise<void> | null = null;

/**
 * One-time async init: spin up the WASM runtime, load all three grammars, and
 * bind a Parser + symbol Query + edge Query per grammar. After this resolves,
 * `parseSource` is fully synchronous. Safe to call repeatedly (shared promise).
 */
export function initTreeSitter(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await Parser.init({ locateFile: () => RUNTIME_WASM });
      const [base, tsExtra, edges] = await Promise.all([
        fs.readFile(SCM_BASE, "utf8"),
        fs.readFile(SCM_TS_EXTRA, "utf8"),
        fs.readFile(SCM_EDGES, "utf8"),
      ]);
      const parsers = {} as Record<GrammarKind, Parser>;
      const queries = {} as Record<GrammarKind, Query>;
      const edgeQueries = {} as Record<GrammarKind, Query>;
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
        // The edge query uses only node types shared by both grammars.
        edgeQueries[kind] = new Query(lang, edges);
      }
      runtime = { parsers, queries, edgeQueries };
    })().catch((err) => {
      initPromise = null; // allow a later retry
      throw err;
    });
  }
  return initPromise;
}

/** Extract symbols AND raw graph edges from a source string for a given
 *  grammar. Requires `initTreeSitter()` to have resolved first (see pipeline).
 */
export function parseSource(
  source: string,
  kind: GrammarKind
): { symbols: ParsedSymbol[]; edges: RawEdge[] } {
  if (!runtime) {
    throw new Error("Call initTreeSitter() before parseSource()");
  }
  const tree = runtime.parsers[kind].parse(source);
  if (!tree) return { symbols: [], edges: [] };

  try {
    const symbols = extractSymbols(tree.rootNode, runtime.queries[kind], kind);
    addDefaultSymbols(tree.rootNode, symbols, kind);
    markExports(tree.rootNode, symbols);
    return {
      symbols,
      edges: [
        ...extractQueryEdges(tree.rootNode, runtime.edgeQueries[kind]),
        ...extractImports(tree.rootNode),
        ...extractHeritageEdges(tree.rootNode),
      ],
    };
  } finally {
    tree.delete();
  }
}

function isTopLevel(node: SyntaxNode): boolean {
  let parent = node.parent;
  while (parent && ["export_statement", "lexical_declaration", "variable_declaration", "ambient_declaration"].includes(parent.type)) {
    parent = parent.parent;
  }
  return parent?.type === "program";
}

function symbolFromNode(node: SyntaxNode, name: string, type: SymbolType, language: GrammarKind): ParsedSymbol {
  let scope = node.parent;
  while (scope?.parent && !["statement_block", "program"].includes(scope.type)) scope = scope.parent;
  return {
    name, type, language,
    lineStart: node.startPosition.row + 1,
    lineEnd: node.endPosition.row + 1,
    startIndex: node.startIndex,
    endIndex: node.endIndex,
    scopeStartIndex: scope?.startIndex ?? node.startIndex,
    scopeEndIndex: scope?.endIndex ?? node.endIndex,
    topLevel: isTopLevel(node),
    exportedNames: [],
  };
}

function isDefaultExport(node: SyntaxNode): boolean {
  return node.children.some((child) => child?.type === "default");
}

/** Anonymous default declarations have no query name capture. */
function addDefaultSymbols(root: SyntaxNode, symbols: ParsedSymbol[], language: GrammarKind) {
  for (const statement of root.namedChildren) {
    if (!statement || statement.type !== "export_statement" || !isDefaultExport(statement)) continue;
    const value = statement.childForFieldName("value") ?? statement.childForFieldName("declaration");
    if (!value || symbols.some((s) => s.startIndex === value.startIndex)) continue;
    const type = ["function_expression", "generator_function", "arrow_function"].includes(value.type)
      ? "function" : value.type === "class" ? "class" : null;
    if (type) symbols.push(symbolFromNode(value, value.childForFieldName("name")?.text ?? "default", type, language));
  }
}

/** Only local exports: re-exports from another module are deliberately deferred. */
function markExports(root: SyntaxNode, symbols: ParsedSymbol[]) {
  const expose = (name: string, exported: string) => {
    const matches = symbols.filter((s) => s.topLevel && s.type !== "import" && s.name === name);
    if (matches.length === 1) matches[0].exportedNames.push(exported);
  };
  for (const statement of root.namedChildren) {
    if (!statement || statement.type !== "export_statement" || statement.childForFieldName("source")) continue;
    if (isDefaultExport(statement)) {
      const value = statement.childForFieldName("value") ?? statement.childForFieldName("declaration");
      if (value?.type === "identifier") expose(value.text, "default");
      else {
        const symbol = symbols.find((s) => s.topLevel && s.startIndex === value?.startIndex);
        if (symbol) symbol.exportedNames.push("default");
      }
    } else {
      for (const symbol of symbols) {
        if (symbol.topLevel && statement.startIndex <= symbol.startIndex && symbol.endIndex <= statement.endIndex) {
          symbol.exportedNames.push(symbol.name);
        }
      }
      const clause = statement.namedChildren.find((n) => n?.type === "export_clause");
      for (const spec of clause?.namedChildren ?? []) {
        const name = spec?.childForFieldName("name");
        if (name) expose(name.text, spec?.childForFieldName("alias")?.text ?? name.text);
      }
    }
  }
}

function extractImports(root: SyntaxNode): RawEdge[] {
  const out: RawEdge[] = [];
  for (const statement of root.namedChildren) {
    if (!statement || statement.type !== "import_statement") continue;
    const source = statement.childForFieldName("source");
    const clause = statement.namedChildren.find((n) => n?.type === "import_clause");
    if (!source || !clause) continue;
    const moduleSpec = source.text.slice(1, -1);
    const typeOnly = statement.children.some((n) => n?.type === "type");
    const push = (name: string, localName: string, importKind: NonNullable<RawEdge["importKind"]>, specTypeOnly = false) => {
      out.push({kind: "import", name, localName, importKind, typeOnly: typeOnly || specTypeOnly,
        module: moduleSpec, line: statement.startPosition.row + 1, index: statement.startIndex});
    };
    for (const child of clause.namedChildren) {
      if (!child) continue;
      if (child.type === "identifier") push("default", child.text, "default");
      if (child.type === "namespace_import") {
        const name = child.namedChildren.find((n) => n?.type === "identifier");
        if (name) push("*", name.text, "namespace");
      }
      if (child.type === "named_imports") {
        for (const spec of child.namedChildren) {
          const name = spec?.childForFieldName("name");
          if (name) push(name.text, spec?.childForFieldName("alias")?.text ?? name.text, "named",
            spec?.children.some((n) => n?.type === "type"));
        }
      }
    }
  }
  return out;
}

function extractSymbols(
  root: SyntaxNode,
  query: Query,
  language: GrammarKind
): ParsedSymbol[] {
  const out: ParsedSymbol[] = [];
  for (const match of query.matches(root)) {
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

    out.push(symbolFromNode(symbolNode, name, type, language));
  }
  return out;
}

/** Raw calls and member calls from the shared query file. */
function extractQueryEdges(root: SyntaxNode, query: Query): RawEdge[] {
  const out: RawEdge[] = [];
  for (const match of query.matches(root)) {
    let name: string | null = null;
    let object: string | null = null;
    let node: SyntaxNode | null = null;
    for (const capture of match.captures) {
      if (capture.name === "name") name = capture.node.text;
      else if (capture.name === "object") object = capture.node.text;
      else if (capture.name === "call")
        node = capture.node;
    }
    if (!node) continue;

    if (node.type === "call_expression") {
      // call_expression
      out.push({
        kind: object ? "member_call" : "call",
        name: name ?? "",
        object: object ?? undefined,
        line: node.startPosition.row + 1,
        index: node.startIndex,
      });
    }
  }
  return out;
}

// Generic heritage names are unwrapped separately, preserving qualification.
const HERITAGE_NAME_NODES = new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
  "nested_type_identifier",
]);

/** Walk the tree for class / interface heritage and emit extends / implements
 *  raw edges. Handled here rather than in a shared query because the node
 *  structure differs between grammars: TypeScript nests an extends_clause /
 *  implements_clause under class_heritage, while JavaScript (and TS) grammars
 *  in tree-sitter-wasms put nothing named — the base expression sits directly
 *  under class_heritage. */
function extractHeritageEdges(root: SyntaxNode): RawEdge[] {
  const out: RawEdge[] = [];

  const push = (kind: "extends" | "implements", valueNode: SyntaxNode) => {
    const name = heritageName(valueNode);
    if (!name) return;
    out.push({ kind, name, line: valueNode.startPosition.row + 1, index: valueNode.startIndex });
  };

  const walk = (n: SyntaxNode) => {
    if (n.type === "class_heritage") {
      const children = n.namedChildren.filter((c): c is SyntaxNode => c !== null);
      let handled = false;
      for (const c of children) {
        if (c.type === "extends_clause" || c.type === "extends_type_clause") {
          for (const v of c.namedChildren) if (v) push("extends", v);
          handled = true;
        } else if (c.type === "implements_clause") {
          for (const v of c.namedChildren) if (v) push("implements", v);
          handled = true;
        }
      }
      // JS grammar: no extends/implements_clause — each child is an extends target.
      if (!handled) {
        for (const c of children) push("extends", c);
      }
      return; // do not recurse into handled heritage clauses
    }
    if (n.type === "interface_declaration") {
      for (const c of n.namedChildren) {
        if (!c) continue;
        if (c.type === "extends_clause" || c.type === "extends_type_clause") {
          for (const v of c.namedChildren) if (v) push("extends", v);
        } else {
          walk(c);
        }
      }
      return;
    }
    for (const c of n.namedChildren) if (c) walk(c);
  };

  walk(root);
  return out;
}

/** Direct heritage name, preserving namespace qualifiers. Returns null if the
 *  node is something else entirely (e.g. `extends mixin()` in JS). */
function heritageName(n: SyntaxNode): string | null {
  if (HERITAGE_NAME_NODES.has(n.type)) return n.text;
  if (n.type === "generic_type") {
    const name = n.childForFieldName("name");
    return name ? heritageName(name) : null;
  }
  if (n.type === "member_expression") {
    return n.text;
  }
  return null;
}
