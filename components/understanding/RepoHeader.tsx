import Link from "next/link";
import { repoHref } from "@/lib/understanding/links";

export function RepoHeader({ repo, title, children }: {
  repo: { owner: string; name: string }; title: string; children?: React.ReactNode;
}) {
  return <header className="space-y-3 border-b pb-6">
    <Link href={repoHref(repo)} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
      <span aria-hidden="true">←</span> {repo.owner}/{repo.name}
    </Link>
    <h1 className="break-words text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
    {children}
  </header>;
}
