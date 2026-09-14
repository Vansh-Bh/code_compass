// Phase 1 stub — repo detail page
export default function RepoPage({
  params,
}: {
  params: { owner: string; name: string };
}) {
  return (
    <main className="max-w-3xl mx-auto px-4 py-10">
      <p className="text-muted-foreground">
        {params.owner}/{params.name} — coming in Phase 1.
      </p>
    </main>
  );
}
