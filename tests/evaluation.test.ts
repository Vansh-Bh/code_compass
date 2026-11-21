import assert from "node:assert/strict";
import { test } from "node:test";
import { meanRanking, measureRanking } from "../lib/mapping/evaluate";
import { parseGoldenDataset } from "../scripts/golden-dataset";

const row = {
  repo: "owner/project", issue_number: 12, pull_number: 15, issue_input_sha256: "a".repeat(64),
  base_sha: "b".repeat(40), head_sha: "c".repeat(40), expected_files: ["src/main.ts"], review: "Verified runtime fix.",
};

test("golden cases pin their snapshots and require unique repository-relative targets", () => {
  const [example] = parseGoldenDataset([row]);
  assert.equal(example.repository, "owner/project");
  assert.deepEqual(example.expectedFiles, ["src/main.ts"]);
  assert.throws(() => parseGoldenDataset([{ ...row, base_sha: "main" }]), /snapshot hashes/);
  assert.throws(() => parseGoldenDataset([{ ...row, repo: "owner/.." }]), /invalid repo/);
  assert.throws(() => parseGoldenDataset([{ ...row, expected_files: ["src/../main.ts"] }]), /expected_files/);
  assert.throws(() => parseGoldenDataset([{ ...row, expected_files: ["main.ts", "main.ts"] }]), /expected_files/);
  assert.throws(() => parseGoldenDataset([row, { ...row, repo: "OWNER/PROJECT" }]), /duplicate issue/);
});

test("top-k metrics count each path once and use the requested cutoff and reviewed target count", () => {
  const relevant = new Set(["src/main.ts", "omitted.ts"]);
  const hit = measureRanking(["readme.md", "readme.md", "src/main.ts"], relevant, 4);
  const miss = measureRanking(["src/other.ts"], relevant, 4);
  assert.deepEqual(hit, { recall: 0.5, reciprocalRank: 0.5, precision: 0.25 });
  assert.deepEqual(miss, { recall: 0, reciprocalRank: 0, precision: 0 });
  assert.deepEqual(meanRanking([hit, miss]), { recall: 0.25, meanReciprocalRank: 0.25, precision: 0.125 });
  assert.equal(meanRanking([]), null);
});
