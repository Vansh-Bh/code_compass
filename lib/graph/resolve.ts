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
  explicitExports: Set<string>;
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
  const declarations = args.symbols.filter((s) => s.type !== "import");
  const exports = declarations.flatMap((symbol) => symbol.exportedNames.map((name): [string, number] => [name, symbol.id]));
  return {
    path: args.path,
    isTest: args.classification === "test",
    symbols: args.symbols,
    exports: uniqueNames(exports),
    explicitExports: new Set(exports.map(([name]) => name)),
    imports: args.symbols.filter((s) => s.type === "import"),
    bindings: new Map(args.importEdges.filter((e) => e.localName).map((e) => [e.localName!, e])),
  };
}

/** Relative module paths. Source substitutions follow the emitted extension. */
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
  const lookup = buildExportLookup(ctx, rawByFile);
  const exportedTarget = (file: FileSymbolIndex, binding: RawEdge, name: string, runtime = false) => {
    const fileId = resolveModuleFileId(file.path, binding.module ?? "", ctx.pathToFileId);
    if (fileId === undefined) return;
    const target = lookup(fileId, name);
    if (target && !(runtime && target.typeOnly)) return target.id;
  };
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
      if (edge.kind === "reexport") continue;
      if (edge.kind === "import") {
        if (edge.importKind === "namespace") continue;
        const target = exportedTarget(file, edge, edge.name);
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
          if ((binding?.importKind === "namespace" || binding?.importKind === "require") && !binding.typeOnly) {
            target = exportedTarget(file, binding, edge.name, true);
            if (target !== undefined) linkImport(binding, target);
          }
        }
      } else {
        target = resolveTarget(file, edge, exportedTarget, linkImport);
      }
      if (!owner || target === undefined) continue;
      const targetSymbol = symbolsById.get(target);
      if ((edge.kind === "call" || edge.kind === "member_call") && targetSymbol?.type !== "function" && targetSymbol?.type !== "method") continue;
      add(owner.id, target, edge.kind === "extends" || edge.kind === "implements" ? edge.kind : "calls");
    }
  }
  return out;
}

interface ExportTarget { id: number; typeOnly: boolean }

function buildExportLookup(ctx: GraphContext, rawByFile: Map<number, RawEdge[]>) {
  const forwards = new Map<number, RawEdge[]>();
  for (const [fileId, edges] of rawByFile) {
    const forwarded = edges.filter(edge => edge.kind === "reexport");
    if (forwarded.length) forwards.set(fileId, forwarded);
  }
  const cache = new Map<string, ExportTarget | null | undefined>();
  return (fileId: number, name: string) => {
    const visiting = new Set<string>();
    let remaining = 256;
    // undefined is absent, null is ambiguous or exceeded the traversal budget.
    const walk = (id: number, name: string): ExportTarget | null | undefined => {
      const key = `${id}:${name}`;
      if (visiting.has(key)) return undefined;
      if (--remaining < 0 || visiting.size >= 32) return null;
      const file = ctx.byFile.get(id);
      if (!file) return undefined;
      const edges = forwards.get(id) ?? [];
      const explicit = edges.filter(edge => edge.exportName === name);
      const local = file.exports.get(name);
      if (file.explicitExports.has(name)) return local === undefined || explicit.length ? null : { id: local, typeOnly: false };
      if (explicit.length > 1) return null;

      const follow = (edge: RawEdge, imported: string) => {
        const targetId = resolveModuleFileId(file.path, edge.module ?? "", ctx.pathToFileId);
        const target = targetId === undefined ? undefined : walk(targetId, imported);
        return target && { id: target.id, typeOnly: target.typeOnly || Boolean(edge.typeOnly) };
      };
      visiting.add(key);
      try {
        if (explicit.length) return follow(explicit[0], explicit[0].name);
        let result: ExportTarget | undefined;
        for (const edge of edges) {
          if (edge.exportName !== undefined || (!edge.commonJS && (name === "default" || name === "module.exports"))) continue;
          const target = follow(edge, name);
          if (target === null || (target && result && target.id !== result.id)) return null;
          if (target && (!result || !target.typeOnly)) result = target;
        }
        return result;
      } finally {
        visiting.delete(key);
      }
    };
    const key = `${fileId}:${name}`;
    if (!cache.has(key)) cache.set(key, walk(fileId, name));
    return cache.get(key);
  };
}

function resolveTarget(
  file: FileSymbolIndex, edge: RawEdge,
  exportedTarget: (file: FileSymbolIndex, binding: RawEdge, name: string, runtime?: boolean) => number | undefined,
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
    return exportedTarget(file, binding, binding.name, edge.kind === "call");
  }
  // Namespace-qualified heritage, e.g. class C extends ns.Base.
  const parts = edge.name.split(".");
  const namespace = file.bindings.get(parts[0]);
  if (parts.length === 2 && (namespace?.importKind === "namespace" || namespace?.importKind === "require")) {
    const target = exportedTarget(file, namespace, parts[1]);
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
