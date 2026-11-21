import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function findHistory(checkout: string, revision: string, terms: string[]) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("History requires an immutable commit SHA");
  const git = async (...args: string[]) => (await exec("git", [
    "--no-replace-objects", "--no-pager", "-C", checkout, ...args,
  ], { timeout: 10000, maxBuffer: 2 * 1024 * 1024 })).stdout;
  const matches = new Map<string, string[]>();
  if (!terms.length) return matches;
  const commits = (await git("log", "--no-merges", "--max-count=12", "--format=%H",
    "--fixed-strings", "--regexp-ignore-case", ...terms.map(term => `--grep=${term}`), revision, "--"))
    .trim().split("\n").filter(Boolean);
  for (const commit of commits) {
    // A shallow boundary can appear parentless. Omit root commits so their
    // entire trees never count as changed-file evidence.
    const paths = (await git("diff-tree", "--no-renames", "--no-commit-id", "--name-only", "-r", "-z", commit, "--"))
      .split("\0").filter(Boolean);
    for (const path of new Set(paths)) {
      const previous = matches.get(path) ?? [];
      previous.push(commit);
      matches.set(path, previous);
    }
  }
  return matches;
}
