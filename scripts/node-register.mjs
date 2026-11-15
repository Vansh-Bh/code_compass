/**
 * Preload that activates the project's ESM resolve hook (node-resolve-hook.mjs)
 * so `lib/*.ts` — written bundler-style with `@/` aliases and extensionless
 * imports — runs under bare Node (24+, native TS type-stripping).
 *
 *   node --import ./scripts/node-register.mjs scripts/verify-graph.ts <owner>/<name>
 */
import { register } from "node:module";

register(new URL("./node-resolve-hook.mjs", import.meta.url), import.meta.url);