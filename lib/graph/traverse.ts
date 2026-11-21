import { sql } from "drizzle-orm";
// Relative (not `@/`) so this module stays loadable from scripts under a bare
// TS runner as well as through Next's bundler.
import { db } from "../db/client";

/**
 * Graph traversal over `symbol_edges` for repository views, evidence assembly,
 * and graph diagnostics.
 */

export interface GraphSymbol {
  id: number;
  name: string;
  type: string;
  path: string;
  lineStart: number;
}

type Row = Record<string, unknown>;

function toGraphSymbols(rows: Row[]): GraphSymbol[] {
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    type: String(r.type),
    path: String(r.path),
    lineStart: Number(r.line_start),
  }));
}

/** Bound queries to a small, explicit number of hops. */
function validateDepth(maxDepth: number) {
  if (!Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 32) {
    throw new RangeError("maxDepth must be an integer between 0 and 32");
  }
}

async function traverseCalls(symbolId: number, maxDepth: number, reverse: boolean): Promise<GraphSymbol[]> {
  validateDepth(maxDepth);
  if (maxDepth === 0) return [];
  const source = reverse ? sql`e.to_symbol_id` : sql`e.from_symbol_id`;
  const target = reverse ? sql`e.from_symbol_id` : sql`e.to_symbol_id`;
  const { rows } = await db.execute(sql`
    WITH RECURSIVE reach(id, depth, visited) AS (
      SELECT ${symbolId}::integer, 0, ARRAY[${symbolId}::integer]
      UNION ALL
      SELECT ${target}, r.depth + 1, r.visited || ${target}
      FROM reach r
      JOIN symbol_edges e ON ${source} = r.id
      WHERE e.edge_type = 'calls' AND r.depth < ${maxDepth}
        AND NOT (${target} = ANY(r.visited))
    )
    SELECT DISTINCT s.id, s.name, s.type, f.path, s.line_start
    FROM reach r
    JOIN symbols s ON s.id = r.id
    JOIN repo_files f ON f.id = s.file_id
    WHERE r.depth > 0 AND s.id != ${symbolId}
    ORDER BY s.name, s.id
  `);
  return toGraphSymbols(rows);
}

/** Everything transitively called by a symbol (excluding the symbol itself). */
export async function getCallees(symbolId: number, maxDepth = 4): Promise<GraphSymbol[]> {
  return traverseCalls(symbolId, maxDepth, false);
}

/** Everything transitively calling a symbol (reverse calls traversal). */
export async function getCallers(symbolId: number, maxDepth = 4): Promise<GraphSymbol[]> {
  return traverseCalls(symbolId, maxDepth, true);
}

export interface Neighbor {
  id: number;
  name: string;
  type: string;
  path: string;
  lineStart: number;
  lineEnd: number;
  edgeType: string;
  /** "out" = this symbol points at the neighbor; "in" = neighbor points here. */
  direction: "out" | "in";
}

/** All one-hop neighbors of `symbolId`, both directions, all edge types. */
export async function getNeighbors(symbolId: number, options: {
  repoId?: number; limit?: number; database?: Pick<typeof db, "execute">;
} = {}): Promise<Neighbor[]> {
  const { repoId, limit, database = db } = options;
  const { rows } = await database.execute(sql`
    WITH pairs AS (
      SELECT from_symbol_id AS a, to_symbol_id AS b, edge_type AS et
      FROM symbol_edges
      WHERE from_symbol_id = ${symbolId} OR to_symbol_id = ${symbolId}
    )
    SELECT DISTINCT n.id, n.name, n.type, f.path, n.line_start, n.line_end,
      p.et AS edge_type,
      CASE WHEN p.a = ${symbolId} THEN 'out' ELSE 'in' END AS direction
    FROM pairs p
    JOIN symbols n ON n.id = CASE WHEN p.a = ${symbolId} THEN p.b ELSE p.a END
    JOIN repo_files f ON f.id = n.file_id AND f.repo_id = n.repo_id
    WHERE ${repoId === undefined ? sql`true` : sql`n.repo_id = ${repoId}`}
    ORDER BY n.name, n.id, edge_type, direction
    ${limit === undefined ? sql`` : sql`LIMIT ${limit}`}
  `);
  return rows.map((r: Record<string, unknown>) => ({
    id: Number(r.id),
    name: String(r.name),
    type: String(r.type),
    path: String(r.path),
    lineStart: Number(r.line_start),
    lineEnd: Number(r.line_end),
    edgeType: String(r.edge_type),
    direction: r.direction as "out" | "in",
  }));
}

/** Given a production symbol, static test-import associations (not coverage). A
 *  `tested_by` edge points FROM a test file's import symbol TO the code it
 *  exercises, so reverse-lookup `to_symbol_id`. */
export async function getTestsOf(symbolId: number): Promise<GraphSymbol[]> {
  const { rows } = await db.execute(sql`
    SELECT DISTINCT s.id, s.name, s.type, f.path, s.line_start
    FROM symbol_edges e
    JOIN symbols s ON s.id = e.from_symbol_id
    JOIN repo_files f ON f.id = s.file_id
    WHERE e.to_symbol_id = ${symbolId} AND e.edge_type = 'tested_by'
    ORDER BY s.name
  `);
  return toGraphSymbols(rows);
}
