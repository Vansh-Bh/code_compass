export interface RepoCandidate {
  owner: string;
  name: string;
  description: string | null;
  stars: number;
  language: string | null;
  lastPushedAt: Date | null;
  hasContributing: boolean;
  goodFirstIssueCount: number;
}

const GITHUB_API = "https://api.github.com";
const LANGUAGES = ["typescript", "python", "go", "rust"];
const PER_LANGUAGE = 10;

async function ghFetch(path: string): Promise<Response> {
  return fetch(`${GITHUB_API}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(process.env.GITHUB_TOKEN
        ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
        : {}),
    },
  });
}

async function hasContributingFile(owner: string, repo: string): Promise<boolean> {
  const res = await ghFetch(
    `/repos/${owner}/${repo}/contents/CONTRIBUTING.md`
  );
  return res.status === 200;
}

async function getGoodFirstIssueCount(owner: string, repo: string): Promise<number> {
  const res = await ghFetch(
    `/repos/${owner}/${repo}/issues?labels=good+first+issue&state=open&per_page=1`
  );
  if (!res.ok) return 0;
  // Use Link header to get total count if available, otherwise count items
  const link = res.headers.get("Link") ?? "";
  const lastMatch = link.match(/page=(\d+)>; rel="last"/);
  if (lastMatch) return parseInt(lastMatch[1], 10);
  const data = await res.json();
  return Array.isArray(data) ? data.length : 0;
}

export async function discoverRepos(): Promise<RepoCandidate[]> {
  const seen = new Set<string>();
  const candidates: RepoCandidate[] = [];

  for (const lang of LANGUAGES) {
    const res = await ghFetch(
      `/search/repositories?q=language:${lang}+topic:open-source+stars:>100&sort=updated&per_page=${PER_LANGUAGE}`
    );
    if (!res.ok) continue;

    const data = await res.json();
    const items: Array<{
      owner: { login: string };
      name: string;
      description: string | null;
      stargazers_count: number;
      language: string | null;
      pushed_at: string | null;
    }> = data.items ?? [];

    for (const item of items) {
      const key = `${item.owner.login}/${item.name}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const [hasContributing, goodFirstIssueCount] = await Promise.all([
        hasContributingFile(item.owner.login, item.name),
        getGoodFirstIssueCount(item.owner.login, item.name),
      ]);

      candidates.push({
        owner: item.owner.login,
        name: item.name,
        description: item.description,
        stars: item.stargazers_count,
        language: item.language,
        lastPushedAt: item.pushed_at ? new Date(item.pushed_at) : null,
        hasContributing,
        goodFirstIssueCount,
      });
    }
  }

  return candidates;
}
