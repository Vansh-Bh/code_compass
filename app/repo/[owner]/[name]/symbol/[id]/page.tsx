import Link from "next/link";
import { notFound } from "next/navigation";
import { RepoHeader } from "@/components/understanding/RepoHeader";
import { loadSymbol, neighborhoodLimit } from "@/lib/graph/symbol-detail";
import type { Neighbor } from "@/lib/graph/traverse";
import { positiveId, repoHref, sourceHref } from "@/lib/understanding/links";
import { findRepository } from "@/lib/understanding/repository";
import { SymbolGraph } from "./SymbolGraph";

export default async function SymbolPage({ params }: { params: Promise<{ owner: string; name: string; id: string }> }) {
  const { owner, name, id } = await params;
  const symbolId = positiveId(id);
  if (!symbolId) notFound();
  const repo = await findRepository(owner, name);
  if (!repo) notFound();
  const detail = await loadSymbol(repo.id, symbolId);
  if (!detail) notFound();
  const { symbol, neighbors, code, truncated } = detail;
  const href = repoHref(repo);
  return <main className="mx-auto w-full max-w-6xl space-y-7 px-4 py-10 sm:px-6">
    <RepoHeader repo={repo} title={symbol.name}>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="rounded bg-secondary px-2 py-1">{symbol.type} · {symbol.language}</span>
        <a href={sourceHref(repo, symbol.revision, symbol.path, symbol.lineStart, symbol.lineEnd)} target="_blank" rel="noreferrer"
          className="break-all font-mono underline underline-offset-2">{symbol.path}:{symbol.lineStart}–{symbol.lineEnd}</a>
        <Link href={`${href}/chat`} className="underline underline-offset-2">Ask about the code</Link>
      </div>
    </RepoHeader>
    <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,19rem)]">
      <div className="min-w-0 space-y-6">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Code path</h2>
          {neighbors.length > 0 ? <SymbolGraph key={symbol.id} center={symbol} neighbors={neighbors} repositoryHref={href} />
            : <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">No indexed relationships for this symbol.</p>}
        </section>
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Indexed source</h2>
          {code ? <div className="overflow-hidden rounded-lg border bg-card">
            <p className="border-b px-3 py-2 font-mono text-xs text-muted-foreground">Lines {code.lineStart}–{code.lineEnd} · {symbol.revision.slice(0, 12)}</p>
            <pre className="max-h-96 overflow-auto p-4 text-xs leading-5">{code.text}</pre>
          </div> : <p className="text-sm text-muted-foreground">Source text was unavailable in the retained snapshot.</p>}
        </section>
      </div>
      <aside className="min-w-0 space-y-4">
        {truncated && <p className="text-xs text-muted-foreground">Showing the first {neighborhoodLimit} indexed relationships.</p>}
        <NeighborList title="Callers" href={href} rows={neighbors.filter(row => row.edgeType === "calls" && row.direction === "in")} />
        <NeighborList title="Callees" href={href} rows={neighbors.filter(row => row.edgeType === "calls" && row.direction === "out")} />
        <NeighborList title="Test imports" href={href}
          rows={neighbors.filter(row => row.edgeType === "tested_by" && row.direction === "in")} />
        <NeighborList title="Other relationships" href={href} showType
          rows={neighbors.filter(row => row.edgeType !== "calls" && !(row.edgeType === "tested_by" && row.direction === "in"))} />
      </aside>
    </div>
  </main>;
}

function NeighborList({ title, href, rows, showType = false }: { title: string; href: string; rows: Neighbor[]; showType?: boolean }) {
  return <section className="space-y-2 rounded-lg border bg-card p-3.5">
    <h2 className="font-semibold">{title}</h2>
    {rows.length === 0 ? <p className="text-xs text-muted-foreground">None found</p>
      : <ul className="divide-y">{rows.map(row => <li key={`${row.id}-${row.edgeType}-${row.direction}`} className="py-2">
        <Link className="break-words text-sm font-medium hover:underline" href={`${href}/symbol/${row.id}`}>{row.name}</Link>
        <p className="break-all font-mono text-xs text-muted-foreground">{row.path}:{row.lineStart}</p>
        {showType && <p className="text-xs text-muted-foreground">{row.direction === "in" ? "Incoming" : "Outgoing"} {row.edgeType === "tested_by" ? "test import" : row.edgeType}</p>}
      </li>)}</ul>}
  </section>;
}
