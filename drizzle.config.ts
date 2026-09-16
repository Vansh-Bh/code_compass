import { config } from "dotenv";
import { resolve } from "node:path";
import type { Config } from "drizzle-kit";

config({ path: resolve(__dirname, ".env.local") });

export default {
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
} satisfies Config;
