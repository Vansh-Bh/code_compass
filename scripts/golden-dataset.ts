import type { PinnedIssueCase } from "./issue-difficulty-cases";

export type GoldenCase = PinnedIssueCase & { expectedFiles: string[]; review: string };

export function parseGoldenDataset(value: unknown): GoldenCase[] {
  if (!Array.isArray(value) || !value.length) throw new Error("Golden dataset must contain at least one case");
  const seen = new Set<string>();
  const matches = (value: unknown, pattern: RegExp): value is string => typeof value === "string" && pattern.test(value);
  const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
  const relative = (value: unknown): value is string => typeof value === "string" && value.length <= 1024
    && !value.includes("\\") && !value.includes("\0")
    && value.split("/").every(segment => segment && segment !== "." && segment !== "..");
  return value.map((raw, index) => {
    const invalid = (field: string) => new Error(`Golden case ${index + 1}: invalid ${field}`);
    if (!raw || typeof raw !== "object") throw invalid("case");
    const { repo, issue_number, pull_number, issue_input_sha256, base_sha, head_sha, expected_files, review } =
      raw as Record<string, unknown>;
    if (!matches(repo, /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i) || /\/(?:\.|\.\.)$/.test(repo)) throw invalid("repo");
    if (!positive(issue_number) || !positive(pull_number)) throw invalid("issue or PR number");
    if (!matches(issue_input_sha256, /^[a-f0-9]{64}$/) || !matches(base_sha, /^[a-f0-9]{40}$/)
      || !matches(head_sha, /^[a-f0-9]{40}$/)) throw invalid("snapshot hashes");
    if (!Array.isArray(expected_files) || !expected_files.length || !expected_files.every(relative)
      || new Set(expected_files).size !== expected_files.length) throw invalid("expected_files");
    if (typeof review !== "string" || !review.trim()) throw invalid("review");
    const key = `${repo.toLowerCase()}#${issue_number}`;
    if (seen.has(key)) throw invalid("duplicate issue");
    seen.add(key);
    return {
      repository: repo as `${string}/${string}`, issue: issue_number, pull: pull_number,
      issueInputSha256: issue_input_sha256, baseSha: base_sha, headSha: head_sha,
      expectedFiles: expected_files, review,
    };
  });
}
