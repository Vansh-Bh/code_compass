import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL!,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

// Suppress dev-mode MaxListenersExceeded warnings — Next.js Turbopack
// re-attaches internal listeners on every recompile.
pool.setMaxListeners(0);
// Idle pooled sockets can be closed by the host/network. The pool removes
// these clients; listening prevents Node from treating it as an uncaught event.
pool.on("error", () => console.error("[db] idle database connection closed; a new connection will be opened when needed"));

export const db = drizzle(pool, { schema });
