export interface GitHubIssue {
  number: number;
  title: string;
  state: "open" | "closed";
  body: string | null;
  labels: { name: string }[];
}
export interface IssuePage {
  issues: GitHubIssue[];
  totalCount: number;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid GitHub issue response");
  return value as Record<string, unknown>;
}

/** Fail closed: malformed/partial responses must not erase an existing list. */
export function parseIssuePage(value: unknown): IssuePage {
  const page = record(value), info = record(page.pageInfo);
  if (!Array.isArray(page.issues) || Number(page.totalCount) < (Array.isArray(page.issues) ? page.issues.length : 0) || !Number.isSafeInteger(page.totalCount) || Number(page.totalCount) < 0
    || typeof info.hasNextPage !== "boolean" || !(info.endCursor === null || typeof info.endCursor === "string")
    || (info.hasNextPage && !info.endCursor)) throw new Error("Invalid GitHub issue pagination");
  const issues = page.issues.map((value): GitHubIssue => {
    const issue = record(value);
    const state = typeof issue.state === "string" ? issue.state.toLowerCase() : "";
    if (!Number.isSafeInteger(issue.number) || Number(issue.number) <= 0 || typeof issue.title !== "string" || !issue.title.trim()
      || issue.title.length > 1024 || !(issue.body === null || typeof issue.body === "string")
      || (typeof issue.body === "string" && issue.body.length > 200000) || !["open", "closed"].includes(state)) throw new Error("Invalid GitHub issue fields");
    const rawLabels = issue.labels === undefined ? [] : Array.isArray(issue.labels) ? issue.labels : record(issue.labels).nodes;
    if (!Array.isArray(rawLabels)) throw new Error("Invalid GitHub issue labels");
    const labels = rawLabels.map((value) => {
      if (typeof value === "string") return { name: value };
      const label = record(value);
      if (typeof label.name !== "string") throw new Error("Invalid GitHub issue label");
      return { name: label.name };
    });
    return { number: Number(issue.number), title: issue.title, body: issue.body as string | null, state: state as GitHubIssue["state"], labels };
  });
  return { issues, totalCount: Number(page.totalCount), pageInfo: { hasNextPage: info.hasNextPage, endCursor: info.endCursor as string | null } };
}
