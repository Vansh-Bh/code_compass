import { createHash } from "node:crypto";
import { collectPREvidence } from "../lib/issues/pr-evidence";
import { github } from "../lib/mcp/github-client";

export const clarityLevels = { minimal: 0, actionable: 1, detailed: 2 } as const;
export const scopeLevels = { small: 0, moderate: 1, involved: 2 } as const;

export interface PinnedIssueCase {
  repository: `${string}/${string}`;
  issue: number;
  pull: number;
  issueInputSha256: string;
  baseSha: string;
  headSha: string;
}

interface ReviewedIssueCase extends PinnedIssueCase {
  clarity: keyof typeof clarityLevels;
  scope: keyof typeof scopeLevels;
  review: string;
}

export const reviewedIssueCases = [
  {
    repository: "preactjs/preact",
    issue: 4952,
    pull: 4957,
    issueInputSha256: "24012fada7dd00fca3baab6d8fa5256445e54d34c6baffc71a355b3b1f2e3147",
    baseSha: "4788838d8bb5c41aad47271ff37b2b44bbe0d05d",
    headSha: "89a721cb9a3f2e49aef467068f6c50ef5f37d7ea",
    clarity: "minimal",
    scope: "small",
    review: "The title names a missing type declaration and the body adds only a version checklist. The PR adds the public debug declaration and drops a redundant JSDoc annotation.",
  },
  {
    repository: "preactjs/preact",
    issue: 4980,
    pull: 4981,
    issueInputSha256: "acc4ebf5457f56a9f6af8733170b1e246b6f2da2afeb3b2ab97553564322e0e9",
    baseSha: "5a02923571f1af8599b77c83f3031057f4c5ddb3",
    headSha: "6c33d1f679c4b470751675fbfb6bb923e6f79147",
    clarity: "detailed",
    scope: "moderate",
    review: "The report identifies the affected version, declaration and failing build check. The landed fix updates the imports and reworks lint configuration and supporting declarations so the check can catch the error.",
  },
  {
    repository: "preactjs/preact",
    issue: 3449,
    pull: 4880,
    issueInputSha256: "b457f3977ad2eb8e50e38185e96b4b43446ab4289b5b3c157ceea6147391ed9e",
    baseSha: "aeb59e0cbb90fb1baf976cd29cd2d99d9faa9870",
    headSha: "d5aa9a7432d3cc4180c839baacbf6d79d0544560",
    clarity: "detailed",
    scope: "moderate",
    review: "The demo and expected rerender make the failure actionable. The patch changes one runtime branch to force error-boundary recovery past memoization and covers two recovery paths in tests.",
  },
  {
    repository: "preactjs/preact",
    issue: 4933,
    pull: 4939,
    issueInputSha256: "9c9aafc9662d89cd66ca1a7460a2c6b22e233e16500f2cff91e9878f143604d5",
    baseSha: "078ed0e8ac8a68de17556c2ea44adb1d2b8985c8",
    headSha: "b712e0c002780e2f6dfc6da3fe5d780b1e788cf7",
    clarity: "detailed",
    scope: "involved",
    review: "The report gives a reproduction and traces the loop to lazy loading and diffing. The frontport changes how Suspense distinguishes pending, resolved-empty and rejected lazy imports and updates asynchronous browser tests.",
  },
  {
    repository: "preactjs/preact",
    issue: 4500,
    pull: 4851,
    issueInputSha256: "f46e6e11ff07f3cb49415d739c507b90f5fc030c4fe74b1ef56d04979d02ce07",
    baseSha: "2712cb53b64a2153f9550f881875592bc7b017a2",
    headSha: "af1bd0f36622928a64d2e540cea97a9bd47dd60d",
    clarity: "detailed",
    scope: "involved",
    review: "Concurrent render examples explain the global document problem. The patch carries the target document through rendering, component updates, child diffing and portals.",
  },
  {
    repository: "expressjs/express",
    issue: 4851,
    pull: 5792,
    issueInputSha256: "648b4185120338905c87bcdf34e39178eb655ecf93472ae63258f714f083bed0",
    baseSha: "160b91cbf79b595712b694c3513c347551d17fbe",
    headSha: "4feefb921828eb4d7d43b62b5cafc9490f0a0df6",
    clarity: "actionable",
    scope: "moderate",
    review: "The report identifies the call and options in prose. A maintainer confirmed the fix when closing the issue. The PR changes expiration behavior in the public API and tests both caller-supplied options.",
  },
  {
    repository: "expressjs/express",
    issue: 2729,
    pull: 4885,
    issueInputSha256: "075b4799b7903b41582fd6e572fc283c0f03808a2ee3ffeff1b4a277f00ae688",
    baseSha: "6ed3439584b6bc77b0f1156f8797700df063fa63",
    headSha: "94869c7b92fa35aca11f07eb10fe5862048d659e",
    clarity: "detailed",
    scope: "moderate",
    review: "The report includes an input example and the before and desired headers. The fix adds array handling for multiple links with one relation and preserves single-link behavior.",
  },
  {
    repository: "expressjs/expressjs.com",
    issue: 2140,
    pull: 2141,
    issueInputSha256: "ae95a269057db4d0b24391af1ebaa018cbef6cbadec6fcc972c3c5ec2af61138",
    baseSha: "7fb7fe1a289000c239c13a07d902ac5969d37e79",
    headSha: "48b15d50bf0d8e77de38b38ab4d4e5a0d3b9691b",
    clarity: "detailed",
    scope: "small",
    review: "The report includes the page, links and browser steps. The patch repeats the same API-version link correction across translations.",
  },
  {
    repository: "expressjs/expressjs.com",
    issue: 2038,
    pull: 2042,
    issueInputSha256: "8243b5beab767cebbff78ac77aa0e448a80d0d4630ee98722f4d31101d1e7968",
    baseSha: "53b9a0e2d8a588d3c466358d19676ea7333d8ff5",
    headSha: "aca4433d021749d57914773248a868881889f698",
    clarity: "actionable",
    scope: "small",
    review: "The report specifies the API behavior and two pages to update. The patch adds examples to the Express 4 and 5 references.",
  },
] as const satisfies readonly ReviewedIssueCase[];

export async function loadReviewedCase(example: PinnedIssueCase) {
  const [owner, name] = example.repository.split("/");
  const issueUrl = `https://github.com/${example.repository}/issues/${example.issue}`;
  const issue = await github.getIssue(owner, name, example.issue);
  const labels = issue.labels.map(label => label.name).sort();
  const fingerprint = (body: string | null) => createHash("sha256")
    .update(JSON.stringify({ title: issue.title, body, labels })).digest("hex");
  const matchingBody = fingerprint(issue.body) === example.issueInputSha256 ||
    (!issue.body && fingerprint(issue.body === null ? "" : null) === example.issueInputSha256);
  if (issue.state !== "closed" || !matchingBody) {
    throw new Error(`Issue differs from the reviewed snapshot: ${issueUrl}`);
  }
  const evidence = await collectPREvidence(github, owner, name, example.pull);
  if (!evidence.merged || evidence.baseSha !== example.baseSha || evidence.headSha !== example.headSha) {
    throw new Error(`PR differs from the reviewed merge: ${evidence.url}`);
  }
  return { owner, name, issueUrl, issue, labels, issueInputSha256: example.issueInputSha256, evidence };
}
