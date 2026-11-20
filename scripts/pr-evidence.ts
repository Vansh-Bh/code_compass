import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { github } = await import("../lib/mcp/github-client");
const { collectPREvidence } = await import("../lib/issues/pr-evidence");
try {
  const [repository, rawNumber, ...extra] = process.argv.slice(2);
  if (!repository || !/^\d+$/.test(rawNumber ?? "") || repository.split("/").length !== 2) {
    throw new Error("Usage: npm run issues:pr -- owner/repository PR_NUMBER [--save [--issue NUMBER --confirm --note REASON]]");
  }
  const [owner, name] = repository.split("/");
  let save = false, confirmed = false, issueNumber: number | undefined, note = "";
  for (let i = 0; i < extra.length; i++) {
    const flag = extra[i];
    if (flag === "--save") save = true;
    else if (flag === "--confirm") confirmed = true;
    else if (flag === "--issue" && /^\d+$/.test(extra[i+1] ?? "")) issueNumber = Number(extra[++i]);
    else if (flag === "--note" && extra[i+1]) note = extra[++i];
    else throw new Error(`Unknown or incomplete option: ${flag}`);
  }
  if ((issueNumber !== undefined || confirmed || note) && (!save || !issueNumber || !confirmed || !note.trim())) {
    throw new Error("To confirm a link, use --save --issue NUMBER --confirm --note 'reason for association'");
  }
  // Reserve stdout for the JSON report; MCP diagnostics belong on stderr.
  console.log = (...args: unknown[]) => console.error(...args);
  let report;
  if (save) {
    const { savePREvidence } = await import("../lib/issues/save-pr-evidence");
    const result = await savePREvidence(github, owner, name, Number(rawNumber), issueNumber === undefined ? undefined : { issueNumber, confirmed, note });
    report = result;
  } else report = await collectPREvidence(github, owner, name, Number(rawNumber));
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} catch (error) {
  console.error(error instanceof Error ? error.message : "PR evidence failed"); process.exitCode = 1;
} finally {
  try { await github.close(); }
  finally {
    if (process.argv.includes("--save")) {
      const { db } = await import("../lib/db/client");
      await db.$client.end();
    }
  }
}
