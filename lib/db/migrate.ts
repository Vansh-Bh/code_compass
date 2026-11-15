import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { ClientBase } from "pg";

/** Upgrade an existing CodeCompass database on one dedicated connection.
 * DDL and its history entry commit together; session locking serializes runners. */
export async function runMigrations(client: ClientBase, directory: string, log: (message: string) => void = console.log) {
  await client.query("SELECT pg_advisory_lock(73422, 0)");
  try {
    const baseline = await client.query("SELECT to_regclass('public.repos') AS repos");
    if (!baseline.rows[0].repos) throw new Error("Base schema missing. Initialize the database with drizzle-kit push before running upgrade migrations.");
    await client.query(`CREATE TABLE IF NOT EXISTS codecompass_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const files = (await readdir(directory)).filter((name) => /^\d+_[\w-]+\.sql$/.test(name)).sort();
    let applied = 0;
    for (const name of files) {
      const source = await readFile(path.join(directory, name), "utf8");
      const checksum = createHash("sha256").update(source).digest("hex");
      const previous = await client.query("SELECT checksum FROM codecompass_migrations WHERE name=$1", [name]);
      if (previous.rows.length) {
        if (previous.rows[0].checksum !== checksum) throw new Error(`Previously applied migration changed: ${name}. Restore it and add a new migration instead.`);
        log(`Already applied: ${name}`); continue;
      }
      // Existing files are also runnable manually. Let this runner own their
      // outer transaction so the SQL and ledger insertion are indivisible.
      const wrapped = source.match(/^((?:\s|--[^\n]*(?:\n|$))*)BEGIN;\s*([\s\S]*?)\s*COMMIT;\s*$/i);
      if (!wrapped) throw new Error(`Migration ${name} must contain one outer BEGIN; ... COMMIT; wrapper`);
      await client.query("BEGIN");
      try {
        await client.query(wrapped[2]);
        await client.query("INSERT INTO codecompass_migrations(name,checksum) VALUES($1,$2)", [name, checksum]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration failed: ${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
      applied++; log(`Applied: ${name}`);
    }
    log(applied ? `${applied} migration(s) applied.` : "Database is up to date.");
  } finally { await client.query("SELECT pg_advisory_unlock(73422, 0)"); }
}
