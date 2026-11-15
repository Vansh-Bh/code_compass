import { config } from "dotenv";
import { Client } from "pg";
import path from "node:path";
import { runMigrations } from "../lib/db/migrate";

config({ path: ".env.local", quiet: true });
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Set it in .env.local before running db:migrate.");
  process.exitCode = 1;
} else {
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    await runMigrations(client, path.resolve("migrations"));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Database migration failed");
    process.exitCode = 1;
  } finally { await client.end(); }
}
