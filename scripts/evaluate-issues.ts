import { createHash } from "node:crypto";
import { config } from "dotenv";
import { collectPREvidence } from "../lib/issues/pr-evidence";
import { github } from "../lib/mcp/github-client";
import { scoreDifficulty } from "../lib/scoring/difficulty";
import { clarityLevels, reviewedIssueCases, scopeLevels } from "./issue-difficulty-cases";

function compareOrder(rows: { reviewed: number; measured: number }[]) {
  const result = { agreed: 0, reversed: 0, tied: 0 };
  for (const [index, first] of rows.entries()) {
    for (const second of rows.slice(index + 1)) {
      const order = Math.sign(first.reviewed - second.reviewed);
      if (order === 0) continue;
      const measuredOrder = Math.sign(first.measured - second.measured);
      if (measuredOrder === 0) result.tied++;
      else if (measuredOrder === order) result.agreed++;
      else result.reversed++;
    }
  }
  return result;
}

async function evaluateCase(example: typeof reviewedIssueCases[number]) {
  const [owner, repo] = example.repository.split("/");
  const issueUrl = `https://github.com/${example.repository}/issues/${example.issue}`;
  const issue = await github.getIssue(owner, repo, example.issue);
  const labels = issue.labels.map((label) => label.name).sort();
  const issueInputSha256 = createHash("sha256")
    .update(JSON.stringify({ title: issue.title, body: issue.body, labels }))
    .digest("hex");
  if (issue.state !== "closed" || issueInputSha256 !== example.issueInputSha256) {
    throw new Error(`Issue differs from the reviewed snapshot: ${issueUrl}`);
  }

  const evidence = await collectPREvidence(github, owner, repo, example.pull);
  if (!evidence.merged || evidence.baseSha !== example.baseSha || evidence.headSha !== example.headSha) {
    throw new Error(`PR differs from the reviewed merge: ${evidence.url}`);
  }

  return {
    issue: { url: issueUrl, title: issue.title, labels, inputSha256: issueInputSha256 },
    pullRequest: {
      url: evidence.url,
      baseSha: evidence.baseSha,
      headSha: evidence.headSha,
      changedFileCount: evidence.changedFileCount,
      files: evidence.files,
    },
    reviewed: { clarity: example.clarity, scope: example.scope, note: example.review },
    score: scoreDifficulty(issue),
  };
}

config({ path: ".env.local", quiet: true });
// Keep MCP diagnostics off stdout so the report can be consumed as JSON.
console.log = (...args: unknown[]) => console.error(...args);
try {
  const cases = [];
  for (const example of reviewedIssueCases) {
    cases.push(await evaluateCase(example));
  }
  const summary = {
    clarityScoreVsReviewedClarity: compareOrder(cases.map(({ reviewed, score }) => ({
      reviewed: clarityLevels[reviewed.clarity], measured: score.clarityScore,
    }))),
    difficultyScoreVsReviewedScope: compareOrder(cases.map(({ reviewed, score }) => ({
      reviewed: scopeLevels[reviewed.scope], measured: score.difficultyScore,
    }))),
    changedFileCountVsReviewedScope: compareOrder(cases.map(({ reviewed, pullRequest }) => ({
      reviewed: scopeLevels[reviewed.scope], measured: pullRequest.changedFileCount,
    }))),
  };
  process.stdout.write(JSON.stringify({ caseSet: "merged-fixes-v1", summary, cases }, null, 2) + "\n");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Issue difficulty evaluation failed");
  process.exitCode = 1;
} finally {
  await github.close();
}
