type Repository = { owner: string; name: string };

export function repoHref({ owner, name }: Repository) {
  return `/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

export function githubRepo({ owner, name }: Repository) {
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

export function sourceHref(repo: Repository, revision: string, path: string, start?: number, end?: number) {
  const lines = start ? `#L${start}${end && end !== start ? `-L${end}` : ""}` : "";
  return `${githubRepo(repo)}/blob/${encodeURIComponent(revision)}/${path.split("/").map(encodeURIComponent).join("/")}${lines}`;
}

export function positiveId(value: string | number): number | undefined {
  if (typeof value === "string" && !/^[1-9]\d{0,9}$/.test(value)) return;
  const id = Number(value);
  if (Number.isInteger(id) && id > 0 && id <= 2147483647) return id;
}
