/**
 * Inspect unresolved relative import specs for an explicitly selected repo, using
 * import symbols (name = module spec) + repo_files paths — no re-ingest needed.
 */
import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), ".env.local") });

const { db } = await import("../lib/db/client");
const { sql } = await import("drizzle-orm");
const { resolveModuleFileId } = await import("../lib/graph/resolve");

const [owner, name] = (process.argv[2] ?? "").split("/");
try {
  if (!owner || !name || process.argv[2]?.split("/").length !== 2) {
    throw new Error("usage: node --import ./scripts/node-register.mjs scripts/probe-modules.ts <owner/name>");
  }
  const { rows: files } = await db.execute(sql`
    SELECT f.path FROM repo_files f
    JOIN repos r ON r.id = f.repo_id
    WHERE r.owner = ${owner} AND r.name = ${name}
  `);
  const pathToFileId = new Map<string, number>();
  files.forEach((f, i) => pathToFileId.set(String(f.path), i));

  const { rows: imports } = await db.execute(sql`
    SELECT s.name AS spec, f.path AS file
    FROM symbols s JOIN repo_files f ON f.id = s.file_id
    JOIN repos r ON r.id = s.repo_id
    WHERE r.owner = ${owner} AND r.name = ${name} AND s.type = 'import'
  `);

  const buckets = { relative: 0, bare: 0, resolved: 0, notFound: 0 };
  const notFound: string[] = [];
  for (const r of imports) {
    const spec = String(r.spec);
    if (!spec.startsWith(".")) {
      buckets.bare++;
      continue;
    }
    buckets.relative++;
    const id = resolveModuleFileId(String(r.file), spec, pathToFileId);
    if (id !== undefined) buckets.resolved++;
    else {
      buckets.notFound++;
      if (notFound.length < 25) notFound.push(`${r.file} → "${spec}"`);
    }
  }

  console.log(JSON.stringify(buckets, null, 2));
  console.log("relative-but-unresolved samples:");
  for (const s of notFound) console.log("  " + s);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Module probe failed");
  process.exitCode = 1;
} finally { await db.$client.end(); }
