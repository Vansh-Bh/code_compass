import type { SearchOptions } from "./policy";

export function searchArguments(args: string[]) {
  const [id, ...rest] = args;
  const raw = rest.includes("--raw");
  const all = rest.includes("--all");
  const query = rest.filter((arg) => arg !== "--raw" && arg !== "--all").join(" ");
  if (!query) throw new Error('Provide a repository ID and query; optionally add --all or --raw');
  return { repoId: Number(id), query,
    options: { scope: raw || all ? "all" : "project", deduplicate: !raw } satisfies SearchOptions };
}
