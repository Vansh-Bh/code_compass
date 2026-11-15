type RepositoryProps = { repoId?: number; owner?: string; name?: string };
type RouteParams = Record<string, string | string[] | undefined>;
export type IssueRefreshRequest = { repoId: number } | { owner: string; name: string };

/** Resolve at click time so a cached page with the older prop shape still
 * supplies an identity. Existing repositories can use their stable ID. */
export function issueRefreshRequest(repo: RepositoryProps, params: RouteParams): IssueRefreshRequest {
  const routeOwner = typeof params.owner === "string" ? params.owner.trim().toLowerCase() : "";
  const routeName = typeof params.name === "string" ? params.name.trim().toLowerCase() : "";
  const owner = routeOwner || repo.owner?.trim().toLowerCase() || "";
  const name = routeName || repo.name?.trim().toLowerCase() || "";
  const matchesRoute = !routeOwner || !routeName || !repo.owner || !repo.name
    || (repo.owner.trim().toLowerCase() === routeOwner && repo.name.trim().toLowerCase() === routeName);
  const repoId = repo.repoId;
  if (typeof repoId === "number" && Number.isSafeInteger(repoId) && repoId > 0 && repoId <= 2147483647 && matchesRoute) {
    return { repoId };
  }
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(owner) || !/^[a-z0-9_.-]{1,100}$/.test(name) || [".", ".."].includes(name)) {
    throw new Error("Unable to identify this repository. Reload the repository page and try again.");
  }
  return { owner, name };
}
