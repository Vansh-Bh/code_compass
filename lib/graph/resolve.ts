import path from "node:path";
import type { SymbolEdgeType } from "@/lib/db/schema";
import type { ParsedSymbol, RawEdge } from "@/lib/parser/typescript";

const MODULE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/** Offsets/exports exist only during this ingestion, not in persisted rows. */
export interface SymbolIdRow extends ParsedSymbol {
  id: number;
}

export interface FileSymbolIndex {
  path: string;
  isTest: boolean;
  symbols: SymbolIdRow[];
  exports: Map<string, number>;
  imports: SymbolIdRow[];
  bindings: Map<string, RawEdge>;
}

export interface GraphContext {
  byFile: Map<number, FileSymbolIndex>;
  pathToFileId: Map<string, number>;
}

export interface SymbolEdgeInsert {
  fromSymbolId: number;
  toSymbolId: number;
  edgeType: SymbolEdgeType;
}

/** Ambiguous duplicate declarations are unresolved rather than first-wins. */
function uniqueNames(entries: [string, number][]): Map<string, number> {
  const result = new Map<string, number>();
  const ambiguous = new Set<string>();
  for (const [name, id] of entries) {
    if (result.has(name) && result.get(name) !== id) ambiguous.add(name);
    result.set(name, id);
  }
  for (const name of ambiguous) result.delete(name);
  return result;
}

export function buildFileIndex(args: {
  path: string;
  classification: string;
  symbols: SymbolIdRow[];
  importEdges: RawEdge[];
}): FileSymbolIndex {
  const declarations = args.symbols.filter((s) => s.topLevel && s.type !== "import");
  return {
    path: args.path,
    isTest: args.classification === "test",
    symbols: args.symbols,
    exports: uniqueNames(declarations.flatMap((s) => s.exportedNames.map((name): [string, number] => [name, s.id]))),
    imports: args.symbols.filter((s) => s.type === "import"),
    bindings: new Map(args.importEdges.filter((e) => e.localName).map((e) => [e.localName!, e])),
  };
}

/** Relative ESM paths only. Source substitutions follow the emitted extension. */
export function resolveModuleFileId(
  importerPath: string,
  spec: string,
  pathToFileId: Map<string, number>
): number | undefined {
  if (!spec.startsWith("./") && !spec.startsWith("../")) return undefined;
  const base = path.posix.join(path.posix.dirname(importerPath), spec);
  const candidates = [base];
  // A source stem can contain dots (e.g. ./util.test) without an extension.
  candidates.push(...MODULE_EXTS.map((ext) => base + ext));
  candidates.push(...MODULE_EXTS.map((ext) => path.posix.join(base, `index${ext}`)));
  if (path.posix.extname(base)) {
    const ext = path.posix.extname(base);
    const substitutions: Record<string, string[]> = {
      ".js": [".ts", ".tsx"], ".jsx": [".tsx", ".ts"], ".mjs": [".mts"], ".cjs": [".cts"],
    };
    candidates.push(...(substitutions[ext] ?? []).map((alt) => base.slice(0, -ext.length) + alt));
  }
  return candidates.map((candidate) => pathToFileId.get(candidate)).find((id) => id !== undefined);
}

/** Resolution misses are normal; programming errors must propagate to the job. */
export function resolveGraph(ctx: GraphContext, rawByFile: Map<number, RawEdge[]>): SymbolEdgeInsert[] {
  const out: SymbolEdgeInsert[] = [];
  const symbolsById = new Map([...ctx.byFile.values()].flatMap((file) => file.symbols.map((symbol) => [symbol.id, symbol] as const)));
  const seen = new Set<string>();
  const add = (from: number, to: number, edgeType: SymbolEdgeType) => {
    if (from === to) return;
    const key = `${from}:${to}:${edgeType}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ fromSymbolId: from, toSymbolId: to, edgeType });
  };
  for (const [fileId, edges] of rawByFile) {
    const file = ctx.byFile.get(fileId);
    if (!file) throw new Error(`Missing graph index for file ${fileId}`);
    const linkImport = (binding: RawEdge, target: number) => {
      const from = file.imports.find((s) => contains(s, binding.index));
      if (!from) throw new Error(`Missing import symbol in ${file.path}:${binding.line}`);
      add(from.id, target, "imports");
      // This is a static test-import association, not execution coverage.
      if (file.isTest) add(from.id, target, "tested_by");
    };
    for (const edge of edges) {
      if (edge.kind === "import") {
        if (edge.importKind === "namespace") continue;
        const target = exportedTarget(ctx, file, edge, edge.name);
        if (target !== undefined) linkImport(edge, target);
        continue;
      }
      const owner = enclosingSymbol(file, edge.index, edge.kind === "extends" || edge.kind === "implements");
      let target: number | undefined;
      if (edge.kind === "member_call") {
        if (edge.object === "this" && owner) {
          target = findInEnclosingClass(file, owner, edge.name);
        } else {
          const binding = file.bindings.get(edge.object ?? "");
          // A default/named import is not a namespace. Do not guess its methods.
          if (binding?.importKind === "namespace" && !binding.typeOnly) {
            target = exportedTarget(ctx, file, binding, edge.name);
            if (target !== undefined) linkImport(binding, target);
          }
        }
      } else {
        target = resolveTarget(ctx, file, edge, linkImport);
      }
      if (!owner || target === undefined) continue;
      const targetSymbol = symbolsById.get(target);
      if ((edge.kind === "call" || edge.kind === "member_call") && targetSymbol?.type !== "function" && targetSymbol?.type !== "method") continue;
      add(owner.id, target, edge.kind === "extends" || edge.kind === "implements" ? edge.kind : "calls");
    }
  }
  return out;
}

function exportedTarget(ctx: GraphContext, file: FileSymbolIndex, binding: RawEdge, name: string): number | undefined {
  const fileId = resolveModuleFileId(file.path, binding.module ?? "", ctx.pathToFileId);
  return fileId === undefined ? undefined : ctx.byFile.get(fileId)?.exports.get(name);
}

function resolveTarget(
  ctx: GraphContext, file: FileSymbolIndex, edge: RawEdge,
  linkImport: (binding: RawEdge, target: number) => void
): number | undefined {
  // Retain nested function lookup without leaking declarations into siblings.
  // Complete lexical binding analysis (parameters/destructuring/etc.) is deferred.
  const locals = file.symbols.filter((s) => s.name === edge.name && s.type !== "import" && s.type !== "method"
    && s.scopeStartIndex <= edge.index && edge.index < s.scopeEndIndex)
    .sort((a, b) => (a.scopeEndIndex - a.scopeStartIndex) - (b.scopeEndIndex - b.scopeStartIndex));
  if (locals.length) {
    const [nearest, next] = locals;
    return next && next.scopeStartIndex === nearest.scopeStartIndex && next.scopeEndIndex === nearest.scopeEndIndex
      ? undefined : nearest.id;
  }
  const binding = file.bindings.get(edge.name);
  if (binding && binding.importKind !== "namespace" && !(binding.typeOnly && edge.kind === "call")) {
    return exportedTarget(ctx, file, binding, binding.name);
  }
  // Namespace-qualified heritage, e.g. class C extends ns.Base.
  const parts = edge.name.split(".");
  const namespace = file.bindings.get(parts[0]);
  if (parts.length === 2 && namespace?.importKind === "namespace") {
    const target = exportedTarget(ctx, file, namespace, parts[1]);
    if (target !== undefined) linkImport(namespace, target);
    return target;
  }
  return undefined;
}

function contains(symbol: SymbolIdRow, index: number): boolean {
  return symbol.startIndex <= index && index < symbol.endIndex;
}

function enclosingSymbol(file: FileSymbolIndex, index: number, heritage = false): SymbolIdRow | undefined {
  return file.symbols.filter((s) => s.type !== "import" && contains(s, index)
    && (!heritage || s.type === "class" || s.type === "interface"))
    .sort((a, b) => (a.endIndex - a.startIndex) - (b.endIndex - b.startIndex))[0];
}

function findInEnclosingClass(file: FileSymbolIndex, from: SymbolIdRow, name: string): number | undefined {
  const cls = file.symbols.filter((s) => s.type === "class" && contains(s, from.startIndex) && from.endIndex <= s.endIndex)
    .sort((a, b) => (a.endIndex - a.startIndex) - (b.endIndex - b.startIndex))[0];
  if (!cls) return undefined;
  const methods = file.symbols.filter((s) => s.type === "method" && s.name === name && contains(cls, s.startIndex) && s.endIndex <= cls.endIndex);
  return methods.length === 1 ? methods[0].id : undefined;
}
