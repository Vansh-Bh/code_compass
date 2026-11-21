import { notFound } from "next/navigation";
import { RepoHeader } from "@/components/understanding/RepoHeader";
import { findRepository } from "@/lib/understanding/repository";
import { RepositoryChat } from "./RepositoryChat";

export default async function ChatPage({ params }: { params: Promise<{ owner: string; name: string }> }) {
  const { owner, name } = await params;
  const repo = await findRepository(owner, name);
  if (!repo) notFound();
  return <main className="mx-auto w-full max-w-3xl space-y-7 px-4 py-10 sm:px-6">
    <RepoHeader repo={repo} title="Ask about the code">
      <p className="text-sm text-muted-foreground">Ask a question about this repository and inspect the indexed source behind the answer.</p>
    </RepoHeader>
    {repo.analyzedRevision ? <RepositoryChat repo={{ id: repo.id, owner: repo.owner, name: repo.name }} />
      : <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">Ingest this repository to ask about its code.</p>}
  </main>;
}
