import { config } from "dotenv";
import { and, eq } from "drizzle-orm";

config({ path: ".env.local", quiet: true });
const { db } = await import("../lib/db/client");
try {
  const [repository, issue, ...flags] = process.argv.slice(2);
  const id = /^[1-9]\d*$/.test(repository ?? "") ? Number(repository) : 0;
  const number = /^[1-9]\d*$/.test(issue ?? "") ? Number(issue) : 0;
  if (![id, number].every(value => Number.isInteger(value) && value > 0 && value <= 2147483647)) {
    throw new Error("Usage: npm run issues:map -- REPO_ID ISSUE_NUMBER [--limit K] [--semantic] [--checkout DIR]");
  }
  let semantic = false, limit = 10, checkout: string | undefined;
  for (let index = 0; index < flags.length; index++) {
    const flag = flags[index];
    if (flag === "--semantic") semantic = true;
    else if (flag === "--limit" && /^[1-9]\d*$/.test(flags[index + 1] ?? "")) limit = Number(flags[++index]);
    else if (flag === "--checkout" && flags[index + 1] && !flags[index + 1].startsWith("--")) checkout = flags[++index];
    else throw new Error(`Unknown or incomplete option: ${flag}`);
  }
  const { issues } = await import("../lib/db/schema");
  const [cached] = await db.select({ title: issues.title, body: issues.body }).from(issues)
    .where(and(eq(issues.repoId, id), eq(issues.number, number)));
  if (!cached) throw new Error("Issue is not cached for this repository. Refresh its issues first.");
  const { rankFiles } = await import("../lib/mapping/rank-files");
  const ranking = await rankFiles(id, cached, { limit, semantic, checkout });
  console.log(JSON.stringify(ranking, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Issue mapping failed");
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
