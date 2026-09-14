import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL!,
});

// Suppress dev-mode MaxListenersExceeded warnings — Next.js Turbopack
// re-attaches internal listeners on every recompile.
pool.setMaxListeners(0);

export const db = drizzle(pool, { schema });
