/**
 * The ESM resolve hook (loader module). Registered by node-register.mjs.
 * Maps `@/` aliases and extensionless relative imports → real files under the
 * project root, so bundler-style `lib/*.ts` runs under bare node.
 */
import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync, statSync } from "node:fs";
import { extname, join, resolve as pathResolve, dirname } from "node:path";

const ROOT = pathResolve(process.cwd());
const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

/** First existing candidate that is a file, else undefined. */
function tryResolve(base) {
  if (existsSync(base) && statSync(base).isFile()) return pathToFileURL(base).href;
  if (!extname(base)) {
    for (const e of EXTS) {
      const c = base + e;
      if (existsSync(c) && statSync(c).isFile()) return pathToFileURL(c).href;
    }
    for (const e of EXTS) {
      const c = join(base, "index" + e);
      if (existsSync(c) && statSync(c).isFile()) return pathToFileURL(c).href;
    }
  }
  return undefined;
}

export function resolve(spec, context, nextResolve) {
  if (spec.startsWith("@/")) {
    const url = tryResolve(join(ROOT, spec.slice(2)));
    if (url) return { url, shortCircuit: true };
  } else if (spec.startsWith(".")) {
    const parentDir = context.parentURL
      ? dirname(fileURLToPath(context.parentURL))
      : ROOT;
    const url = tryResolve(pathResolve(parentDir, spec));
    if (url) return { url, shortCircuit: true };
  }
  return nextResolve(spec, context);
}