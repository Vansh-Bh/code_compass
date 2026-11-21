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
export type RawEdgeKind = "call" | "member_call" | "extends" | "implements" | "import" | "reexport";

export interface RawEdge {
  kind: RawEdgeKind;
  /** Called / extended / implemented name, or the imported export name. */
  name: string;
  /** member_call only: the receiver (`this`, `super`, an import binding…). */
  object?: string;
  /** Import or re-export module specifier as written (quotes stripped). */
  module?: string;
  localName?: string;
  importKind?: "named" | "default" | "namespace" | "require";
  /** reexport only: the public name, omitted for export-star forwarding. */
  exportName?: string;
  /** CommonJS module.exports forwarding also exposes the module value. */
  commonJS?: boolean;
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
    const imports = extractImports(tree.rootNode);
    addDefaultSymbols(tree.rootNode, symbols, kind);
    markExports(tree.rootNode, symbols);
    const commonJS = extractCommonJS(tree.rootNode, symbols, imports, kind);
    return {
      symbols,
      edges: [
        ...extractQueryEdges(tree.rootNode, runtime.edgeQueries[kind]),
        ...imports,
        ...extractReexports(tree.rootNode, imports, symbols),
        ...commonJS,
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

/** Direct declarations and local export aliases. */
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

function extractReexports(root: SyntaxNode, imports: RawEdge[], symbols: ParsedSymbol[]): RawEdge[] {
  const out: RawEdge[] = [];
  const localBindings = new Map(imports.map(edge => [edge.localName, edge]));
  const localNames = new Set(symbols.filter(symbol => symbol.topLevel && symbol.type !== "import").map(symbol => symbol.name));
  for (const statement of root.namedChildren) {
    if (statement?.type !== "export_statement" || statement.hasError) continue;
    const source = statement.childForFieldName("source");
    const modulePath = source?.text.slice(1, -1);
    const typeOnly = statement.children.some(node => node?.type === "type");
    const clause = statement.namedChildren.find(node => node?.type === "export_clause");
    const namespace = statement.namedChildren.find(node => node?.type === "namespace_export");
    const anchor = { kind: "reexport" as const, index: statement.startIndex, line: statement.startPosition.row + 1 };
    if (clause) {
      for (const spec of clause.namedChildren) {
        const name = spec?.childForFieldName("name");
        if (!spec || !name) continue;
        const binding = !modulePath && !localNames.has(name.text) ? localBindings.get(name.text) : undefined;
        const targetModule = modulePath ?? binding?.module;
        if (!targetModule || binding?.importKind === "namespace") continue;
        out.push({ ...anchor, name: binding?.name ?? name.text, module: targetModule,
          exportName: spec.childForFieldName("alias")?.text ?? name.text,
          typeOnly: typeOnly || binding?.typeOnly || spec.children.some(node => node?.type === "type") });
      }
    } else if (namespace?.firstNamedChild) {
      out.push({ ...anchor, name: "*", exportName: namespace.firstNamedChild.text });
    } else if (modulePath && statement.children.some(node => node?.type === "*")) {
      out.push({ ...anchor, name: "*", module: modulePath, typeOnly });
    }
  }
  return out;
}

function member(node: SyntaxNode | null): { object: SyntaxNode; name: string } | undefined {
  if (node?.type !== "member_expression" || node.childForFieldName("optional_chain")) return;
  const object = node.childForFieldName("object");
  const property = node.childForFieldName("property");
  if (object && property?.type === "property_identifier") return { object, name: property.text };
}

function requireModule(value: SyntaxNode | null): string | undefined {
  if (value?.type !== "call_expression" || value.childForFieldName("function")?.text !== "require") return;
  const args = value.childForFieldName("arguments")?.namedChildren.filter(node => node?.type !== "comment");
  if (args?.length === 1 && args[0]?.type === "string") return args[0].text.slice(1, -1);
}

/** Follow static top-level bindings and assignments in source order. */
function extractCommonJS(root: SyntaxNode, symbols: ParsedSymbol[], imports: RawEdge[], language: GrammarKind): RawEdge[] {
  const out: RawEdge[] = [];
  const statements = root.namedChildren.filter(node => node !== null);
  const declarations = statements.filter(node => ["lexical_declaration", "variable_declaration"].includes(node.type))
    .flatMap(node => node.namedChildren.filter((child): child is SyntaxNode => child?.type === "variable_declarator"));
  const declared = new Set([...symbols.filter(symbol => symbol.topLevel).map(symbol => symbol.name),
    ...imports.map(edge => edge.localName), ...declarations.map(node => node.childForFieldName("name")?.text)]);
  const bindings = new Map<string, RawEdge>();
  const anchor = (node: SyntaxNode) => ({ index: node.startIndex, line: node.startPosition.row + 1 });
  if (!declared.has("require")) {
    for (const declaration of declarations) {
      if (declaration.hasError) continue;
      const left = declaration.childForFieldName("name");
      const value = declaration.childForFieldName("value");
      const property = member(value);
      const modulePath = requireModule(property?.object ?? value);
      if (!modulePath) continue;
      const addBinding = (name: string, localName: string, importKind: "named" | "require") => {
        const edge: RawEdge = { ...anchor(declaration), kind: "import", name, localName, importKind, module: modulePath };
        bindings.set(localName, edge);
        out.push(edge);
      };
      const count = out.length;
      if (left?.type === "identifier") addBinding(property?.name ?? "module.exports", left.text, property ? "named" : "require");
      if (left?.type === "object_pattern" && !property) {
        for (const entry of left.namedChildren) {
          if (!entry) continue;
          const key = entry.childForFieldName("key");
          const alias = entry.childForFieldName("value");
          if (entry.type === "shorthand_property_identifier_pattern") addBinding(entry.text, entry.text, "named");
          if (key?.type === "property_identifier" && alias?.type === "identifier") addBinding(key.text, alias.text, "named");
        }
      }
      if (out.length > count) symbols.push(symbolFromNode(declaration, modulePath, "import", language));
    }
  }

  const exported = new Map<string, { value: SyntaxNode; statement: SyntaxNode }>();
  let aliasesModule = true;
  for (const statement of statements) {
    let assignment = statement.type === "expression_statement" ? statement.firstNamedChild : null;
    if (assignment?.type !== "assignment_expression" || assignment.hasError) continue;
    const outer = assignment.childForFieldName("left");
    const nested = assignment.childForFieldName("right");
    const outerMember = member(outer);
    const innerMember = member(nested?.childForFieldName("left") ?? null);
    const relinksExports = !declared.has("exports") && !declared.has("module") && nested?.type === "assignment_expression"
      && ((outer?.text === "exports" && innerMember?.object.text === "module" && innerMember.name === "exports")
        || (outerMember?.object.text === "module" && outerMember.name === "exports" && nested.childForFieldName("left")?.text === "exports"));
    if (relinksExports && outer?.text === "exports") assignment = nested;
    const left = assignment.childForFieldName("left");
    const right = (relinksExports ? nested : assignment).childForFieldName("right");
    if (!right) continue;
    if (left?.type === "identifier" && left.text === "exports") aliasesModule = false;
    const target = member(left);
    if (!target) continue;
    const object = member(target.object);
    if (!declared.has("module") && target.object.text === "module" && target.name === "exports") {
      aliasesModule = relinksExports;
      exported.clear();
      if (right.type === "object") {
        for (const entry of right.namedChildren) {
          if (!entry) continue;
          const key = entry.childForFieldName("key") ?? entry.childForFieldName("name");
          const value = entry.type === "pair" ? entry.childForFieldName("value") : entry;
          if (entry.type === "shorthand_property_identifier") exported.set(entry.text, { value: entry, statement });
          if (key?.type === "property_identifier" && value) exported.set(key.text, { value, statement });
          // A spread or computed key may overwrite any preceding property.
          if (entry.type === "spread_element" || key?.type === "computed_property_name") exported.clear();
        }
      } else {
        exported.set("module.exports", { value: right, statement });
      }
    } else if ((!declared.has("exports") && aliasesModule && target.object.text === "exports")
      || (!declared.has("module") && object?.object.text === "module" && object.name === "exports")) {
      exported.set(target.name, { value: right, statement });
    }
  }
  for (const [exportName, { value, statement }] of exported) {
    const property = member(value);
    const binding = bindings.get(property?.object.text ?? value.text);
    const modulePath = !declared.has("require") ? requireModule(property?.object ?? value) : undefined;
    if (modulePath || (binding && (!property || binding.importKind === "require"))) {
      const name = property?.name ?? binding?.name ?? "module.exports";
      const forwardsModule = exportName === "module.exports" && name === "module.exports";
      out.push({ ...anchor(statement), kind: "reexport", module: modulePath ?? binding?.module,
        name, exportName: forwardsModule ? undefined : exportName, commonJS: forwardsModule });
      continue;
    }
    const symbol = commonJSExportSymbol(value, exportName, symbols, language);
    if (symbol) {
      symbol.exportedNames.push(exportName);
    } else {
      // An explicit value shadows any same-named symbol inherited via forwarding.
      out.push({ ...anchor(statement), kind: "reexport", name: exportName, exportName });
    }
  }
  return out;
}

function commonJSExportSymbol(value: SyntaxNode, exportName: string, symbols: ParsedSymbol[], language: GrammarKind) {
  if (value.type === "identifier" || value.type === "shorthand_property_identifier") {
    const matches = symbols.filter(symbol => symbol.topLevel && symbol.type !== "import" && symbol.name === value.text);
    return matches.length === 1 ? matches[0] : undefined;
  }
  if (!["class", "method_definition", "function_expression", "generator_function", "arrow_function"].includes(value.type)) return;
  const existing = symbols.find(row => row.startIndex === value.startIndex && row.endIndex === value.endIndex);
  if (existing) return existing;
  const type = value.type === "class" ? "class" : "function";
  const symbol = symbolFromNode(value, value.childForFieldName("name")?.text ?? exportName, type, language);
  symbols.push(symbol);
  return symbol;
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
