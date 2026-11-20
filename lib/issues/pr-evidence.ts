export interface PREvidenceSource {
  readPullRequest(owner: string, repo: string, number: number, method: "get" | "get_files", page?: number): Promise<unknown>;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid PR response");
  return value as Record<string, unknown>;
}
function metadata(value: unknown, number: number) {
  const pr = record(value), head = record(pr.head), base = record(pr.base);
  if (pr.number !== number || typeof pr.title !== "string" || typeof pr.merged !== "boolean"
    || !["open", "closed"].includes(String(pr.state)) || !(pr.body == null || typeof pr.body === "string")
    || !Number.isSafeInteger(pr.changed_files) || Number(pr.changed_files) < 0
    || typeof head.sha !== "string" || !/^[a-f0-9]{40}$/i.test(head.sha)
    || typeof base.sha !== "string" || !/^[a-f0-9]{40}$/i.test(base.sha)) throw new Error("Invalid PR metadata");
  return { number, title: pr.title, body: (pr.body ?? "") as string, merged: pr.merged,
    state: String(pr.state), changedFiles: Number(pr.changed_files), head: head.sha, base: base.sha };
}

/** Collect a bounded, complete snapshot; a changed PR must be retried. */
export async function collectPREvidence(source: PREvidenceSource, owner: string, name: string, number: number) {
  owner = owner.trim().toLowerCase(); name = name.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(owner) || !/^[a-z0-9_.-]{1,100}$/.test(name)
    || [".", ".."].includes(name) || !Number.isSafeInteger(number) || number <= 0) throw new Error("Valid owner, repository and positive PR number are required");
  const before = metadata(await source.readPullRequest(owner, name, number, "get"), number);
  if (before.changedFiles > 1000) throw new Error("PR exceeds the 1,000-file evidence limit");
  const files: { path: string; previousPath: string | null; status: string; additions: number; deletions: number }[] = [];
  const seen = new Set<string>();
  for (let page = 1; files.length < before.changedFiles; page++) {
    const raw = await source.readPullRequest(owner, name, number, "get_files", page);
    if (!Array.isArray(raw) || !raw.length || raw.length > 100) throw new Error("Incomplete PR file response");
    for (const value of raw) {
      const file = record(value);
      if (typeof file.filename !== "string" || !file.filename || seen.has(file.filename)
        || typeof file.status !== "string" || !["added", "removed", "modified", "renamed", "copied", "changed", "unchanged"].includes(file.status)
        || !Number.isSafeInteger(file.additions ?? 0) || Number(file.additions ?? 0) < 0
        || !Number.isSafeInteger(file.deletions ?? 0) || Number(file.deletions ?? 0) < 0
        || !(file.previous_filename == null || typeof file.previous_filename === "string")) throw new Error("Invalid or duplicate PR file");
      seen.add(file.filename);
      files.push({ path: file.filename, previousPath: file.previous_filename as string ?? null,
        status: file.status, additions: Number(file.additions ?? 0), deletions: Number(file.deletions ?? 0) });
    }
    if (files.length > before.changedFiles || (raw.length < 100 && files.length !== before.changedFiles)) throw new Error("Incomplete PR file count");
  }
  const after = metadata(await source.readPullRequest(owner, name, number, "get"), number);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("PR changed while collecting evidence; retry");
  // Text references are explicit mentions, not verified closing relationships.
  const references = new Set<string>();
  for (const match of before.body.matchAll(/https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/issues\/(\d+)\b|(?<![\w/])(?:(\w[\w-]*)\/([\w.-]+))?#(\d+)\b/g)) {
    const issueOwner = (match[1] || match[4] || owner).toLowerCase();
    const issueRepo = (match[2] || match[5] || name).toLowerCase();
    const issueNumber = Number(match[3] || match[6]);
    if (Number.isSafeInteger(issueNumber) && issueNumber > 0) references.add(`https://github.com/${issueOwner}/${issueRepo}/issues/${issueNumber}`);
  }
  return { version: "pr-evidence-v1", repository: `${owner}/${name}`, number, title: before.title,
    url: `https://github.com/${owner}/${name}/pull/${number}`, state: before.state, merged: before.merged,
    headSha: before.head, baseSha: before.base, fetchedAt: new Date().toISOString(),
    complete: true, changedFileCount: files.length, files, mentionedIssueUrls: [...references],
    interpretation: "PR file changes and body mentions only; mentions do not prove closure or similarity to another issue. Difficulty scores are unchanged." };
}

export type PREvidence = Awaited<ReturnType<typeof collectPREvidence>>;
