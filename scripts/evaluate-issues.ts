import { config } from "dotenv";
import { github } from "../lib/mcp/github-client";
import { scoreDifficulty } from "../lib/scoring/difficulty";
import { clarityLevels, loadReviewedCase, reviewedIssueCases, scopeLevels } from "./issue-difficulty-cases";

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
  const { issue, issueUrl, labels, issueInputSha256, evidence } = await loadReviewedCase(example);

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
