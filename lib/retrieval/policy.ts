import { sql } from "drizzle-orm";

export type Corpus = "application" | "documentation" | "reference" | "generated";
export interface SearchOptions {
  scope?: "project" | "all";
  deduplicate?: boolean;
}

// Patterns are shared by JS inspection/tests and PostgreSQL (~*) filtering.
// Classify at query time so existing chunks/vectors need no migration/backfill.
const generated = "(^|/)(node_modules|vendor|dist|build|coverage|__generated__|generated|\\.next|\\.cache)(/|$)|\\.(min\\.(js|css)|map|lock)$|(^|/)[^/]+\\.generated\\.[^/]+$";
const reference = "(^|/)(docs?|documentation)/(research|archive|archives|snapshots)(/|$)|(^|/)(third_party|third-party|external|__fixtures__|fixtures)(/|$)|^\\.github/prompts/|(^|/)(license|copying|notice)(\\.[^/]+)?$";
const documentation = "(^|/)(docs?|documentation)(/|$)|\\.(md|mdx|rst|adoc|txt)$|(^|/)(readme|contributing|changelog)(\\.[^/]+)?$";
const generatedMarker = "@generated|generated file[^\n]*do not edit|automatically generated[^\n]*do not edit";

export function classifyCorpus(path: string, classification: string, content = ""): Corpus {
  if (classification === "generated" || new RegExp(generated, "i").test(path) || new RegExp(generatedMarker, "i").test(content.slice(0, 512))) return "generated";
  if (new RegExp(reference, "i").test(path)) return "reference";
  if (classification === "doc" || new RegExp(documentation, "i").test(path)) return "documentation";
  return "application";
}

/** Used only with fixed internal aliases: repo_files f, chunks c. */
export const corpusExpression = sql`CASE
  WHEN f.classification = 'generated' OR f.path ~* ${generated} OR left(c.content,512) ~* ${generatedMarker} THEN 'generated'
  WHEN f.path ~* ${reference} THEN 'reference'
  WHEN f.classification = 'doc' OR f.path ~* ${documentation} THEN 'documentation'
  ELSE 'application' END`;

export function searchPolicy(options: SearchOptions, limit: number) {
  const scope = options.scope ?? "project";
  const deduplicate = options.deduplicate ?? true;
  if (!["project", "all"].includes(scope) || typeof deduplicate !== "boolean") throw new RangeError("Invalid search options");
  return { scope, deduplicate,
    filter: scope === "all" ? sql`true` : sql`${corpusExpression} IN ('application','documentation')`,
    candidateLimit: deduplicate ? Math.min(500, limit * 20) : limit };
}

interface Evidence { path: string; revision: string; lineStart: number; lineEnd: number; content: string }

/** Keep the best-ranked candidate, suppress overlapping evidence, and permit
 * at most two distinct passages/file. Scores and original evidence stay intact. */
export function diversifyResults<T extends Evidence>(ranked: T[], limit: number, deduplicate = true): T[] {
  if (!deduplicate) return ranked.slice(0, limit);
  const selected: T[] = [];
  for (const row of ranked) {
    const sameFile = selected.filter((previous) => previous.path === row.path && previous.revision === row.revision);
    if (sameFile.length >= 2) continue;
    const normalized = row.content.replace(/\s+/g, " ").trim();
    if (sameFile.some((previous) => {
      const overlap = Math.max(0, Math.min(previous.lineEnd, row.lineEnd) - Math.max(previous.lineStart, row.lineStart) + 1);
      const smaller = Math.min(previous.lineEnd - previous.lineStart + 1, row.lineEnd - row.lineStart + 1);
      return overlap / smaller >= 0.6 || previous.content.replace(/\s+/g, " ").trim() === normalized;
    })) continue;
    selected.push(row);
    if (selected.length === limit) break;
  }
  return selected;
}
