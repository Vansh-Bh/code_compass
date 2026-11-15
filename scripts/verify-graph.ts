/**
 * Phase 4 verify/debug script — the design doc's "debug script" and "Done
 * When". Given an ingested repo, prints the `symbol_edges` inventory, then the
 * real callers/callees/tests closure of one chosen symbol through recursive
 * CTEs — every row is cross-checkable against source (`github.com/<owner>/<repo>`
 * at the printed path:line, per the plain "string resolution, not execution" contract).
 *
 *   node --import ./scripts/node-register.mjs scripts/verify-graph.ts <owner>/<name> [symbolStartsWith]
 *
 * (Run under a plain `node --import` of the repo's ESM resolve-loader — see
 * scripts/node-register.mjs — which maps `@/` + extensionless imports so lib/*
 * loads under bare node, no tsx.)
 */
import { config } from "dotenv";
import { resolve } from "node:path";

config({ path: resolve(process.cwd(), ".env.local") });

// Dynamic imports after dotenv loads DATABASE_URL (the pool reads it at init).
const { db } = await import("../lib/db/client");
const { repos, repoFiles, symbols } = await import("../lib/db/schema");
const { sql } = await import("drizzle-orm");
const { getCallees, getCallers, getTestsOf, getNeighbors } = await import(
  "../lib/graph/traverse"
);

try {
  const argRepo = process.argv[2] ?? "";
  const wanted = process.argv[3];
  const [owner = "", name = ""] = argRepo.split("/");

  if (!owner || !name || argRepo.split("/").length !== 2) {
    throw new Error("usage: node --import ./scripts/node-register.mjs scripts/verify-graph.ts <owner/name> [symbolStartsWith]");
  }

  const [repo] = await db
    .select()
    .from(repos)
    .where(sql`${repos.owner} = ${owner} AND ${repos.name} = ${name}`)
    .limit(1);
  if (!repo) {
    throw new Error(`repo ${owner}/${name} not ingested`);
  }
  console.log(`# ${owner}/${name} (repo id ${repo.id}, status ${repo.status})\n`);

  // ── 1. Edge inventory for this repo ─────────────────────────────────────────
  const { rows: edgeCounts } = await db.execute(sql`
    SELECT e.edge_type, count(*)::int AS n
    FROM symbol_edges e
    JOIN symbols s ON s.id = e.from_symbol_id
    WHERE s.repo_id = ${repo.id}
    GROUP BY e.edge_type
    ORDER BY n DESC
  `);
  console.log("edge counts by type:");
  let total = 0;
  for (const r of edgeCounts) {
    const n = Number(r.n);
    total += n;
    console.log(`  ${String(r.edge_type).padEnd(10)} ${n}`);
  }
  console.log(`  ${"total".padEnd(10)} ${total}\n`);

  // ── 2. Data-integrity sanity: self-edges + duplicate (from,to,type) rows ────
  const { rows: dupes } = await db.execute(sql`
    SELECT from_symbol_id, to_symbol_id, edge_type, count(*)::int AS n
    FROM symbol_edges
    GROUP BY from_symbol_id, to_symbol_id, edge_type
    HAVING count(*) > 1
  `);
  const { rows: selfs } = await db.execute(sql`
    SELECT count(*)::int AS n FROM symbol_edges WHERE from_symbol_id = to_symbol_id
  `);
  const selfCount = Number(selfs[0]?.n ?? 0);
  console.log(
    selfCount === 0 && dupes.length === 0
      ? "✓ no self-edges; no (from,to,type) duplicates\n"
      : `⚠ ${selfCount} self-edges, ${dupes.length} duplicate (from,to,type) rows\n`
  );

  // ── 3. Target symbol ────────────────────────────────────────────────────────
  interface Target {
    id: number;
    name: string;
    type: string;
    lineStart: number;
    filePath: string;
  }

  async function pickTarget(): Promise<Target | undefined> {
    const sel = {
      id: symbols.id,
      name: symbols.name,
      type: symbols.type,
      lineStart: symbols.lineStart,
      filePath: repoFiles.path,
    };
    if (wanted) {
      const rows = await db
        .select(sel)
        .from(symbols)
        .innerJoin(repoFiles, sql`${symbols.fileId} = ${repoFiles.id}`)
        .where(sql`${symbols.repoId} = ${repo.id} AND ${symbols.name} LIKE ${wanted + "%"}`)
        .orderBy(sql`CASE WHEN ${symbols.type} = 'import' THEN 1 ELSE 0 END, ${symbols.lineStart}`)
        .limit(10);
      if (rows.length === 1) return rows[0] as Target;
      if (rows.length > 1) {
        console.log(`symbols starting with "${wanted}" (${rows.length}) — picked the first non-import:`);
        for (const r of rows) console.log(`  ${r.name} (${r.type}) ${r.filePath}:${r.lineStart}`);
        const [best] = rows.filter((r) => r.type !== "import");
        if (best) return best as Target;
        return rows[0] as Target;
      }
      console.log(`no symbol starts with "${wanted}" — falling back to most-connected.`);
    }
    // Most-connected non-import symbol in the repo (highest degree, both directions).
    const { rows } = await db.execute(sql`
      SELECT s.id, s.name, s.type, s.line_start, f.path AS "filePath",
        (SELECT count(*) FROM symbol_edges e
          WHERE e.from_symbol_id = s.id OR e.to_symbol_id = s.id) AS deg
      FROM symbols s
      JOIN repo_files f ON f.id = s.file_id
      WHERE s.repo_id = ${repo.id} AND s.type != 'import'
      ORDER BY deg DESC, s.line_start
      LIMIT 1
    `);
    const [row] = rows as unknown as {
      id: string;
      name: string;
      type: string;
      line_start: number;
      filePath: string;
    }[];
    if (row) {
      return {
        id: Number(row.id),
        name: row.name,
        type: row.type,
        lineStart: Number(row.line_start),
        filePath: row.filePath,
      };
    }
    return undefined;
  }

  // ── 4. Print the graph closure of the target ────────────────────────────────
  const target = await pickTarget();
  if (!target) {
    throw new Error("no symbols in this repo to traverse");
  }
  console.log(`\n## symbol: ${target.name} (${target.type}) — ${target.filePath}:${target.lineStart}\n`);

  const printRow = (r: { name: string; type: string; path: string; lineStart: number }) =>
    `  ${r.name} (${r.type}) ${r.path}:${r.lineStart}`;

  const [callees, callers, tests, neighbors] = await Promise.all([
    getCallees(target.id),
    getCallers(target.id),
    getTestsOf(target.id),
    getNeighbors(target.id),
  ]);

  console.log(`callees (calls, transitive ≤4 hops, ${callees.length}):`);
  for (const r of callees) console.log(printRow(r));
  console.log(`\ncallers (reverse calls, transitive ≤4 hops, ${callers.length}):`);
  for (const r of callers) console.log(printRow(r));
  console.log(`\ntests covering it (tested_by, ${tests.length}):`);
  for (const r of tests) console.log(printRow(r));
  console.log(`\none-hop neighbors, all edge types (${neighbors.length}):`);
  for (const n of neighbors) {
    console.log(
      `  ${n.edgeType.padEnd(10)} ${n.direction === "out" ? "→" : "←"} ${printRow(n)}`
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Graph verification failed");
  process.exitCode = 1;
} finally { await db.$client.end(); }
