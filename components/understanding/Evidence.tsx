"use client";

import type { Claim, Evidence, SourceLocation } from "@/lib/explain/types";
import { githubRepo, sourceHref } from "@/lib/understanding/links";

type Repo = { owner: string; name: string };

export function ClaimText({ claim, prefix }: { claim: Claim; prefix: string }) {
  return <>
    <span className="whitespace-pre-wrap break-words">{claim.text.split(/(`[^`\n]+`)/).map((part, index) => index % 2
      ? <code key={index} className="rounded bg-secondary px-1 text-[0.9em]">{part.slice(1, -1)}</code> : part)}</span>
    <span className="ml-1.5 inline-flex flex-wrap gap-1 align-baseline">
      {claim.citations.map(id => <a key={id} href={`#${prefix}-${id}`} aria-label={`See evidence ${id}`}
        onClick={() => document.getElementById(`${prefix}-${id}`)?.querySelector("details")?.setAttribute("open", "")}
        className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground hover:underline">{id}</a>)}
    </span>
  </>;
}

function SourceLink({ location, repo, revision }: { location: SourceLocation; repo: Repo; revision: string }) {
  const { path, lineStart, lineEnd } = location;
  return <a href={sourceHref(repo, revision, path, lineStart, lineEnd)} target="_blank" rel="noreferrer"
    className="break-all font-mono text-xs underline decoration-muted-foreground underline-offset-2">
    {path}:{lineStart}{lineEnd !== lineStart ? `–${lineEnd}` : ""}
  </a>;
}

export function EvidenceList({ evidence, repo, revision, prefix }: {
  evidence: Evidence[]; repo: Repo; revision: string; prefix: string;
}) {
  return <ol className="divide-y rounded-lg border bg-card">
    {evidence.map(item => <li key={item.id} id={`${prefix}-${item.id}`}
      className="scroll-mt-4 px-3.5 py-3 text-sm target:bg-secondary">
      <div className="flex gap-3">
        <span className="shrink-0 pt-0.5 font-mono text-xs text-muted-foreground">{item.id}</span>
        <div className="min-w-0 space-y-1">
          {item.kind === "source" && <>
            <SourceLink location={item} repo={repo} revision={revision} />
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">{item.symbol ? `Read excerpt · ${item.symbol}` : "Read indexed excerpt"}</summary>
              <pre className="mt-2 max-h-60 overflow-auto rounded-md bg-muted p-2.5 text-xs leading-5">{item.text}</pre>
            </details>
          </>}
          {item.kind === "relationship" && <div className="space-y-1">
            <p className="break-words text-xs"><strong>{item.from.symbol}</strong> → {item.relation === "tested_by" ? "test import" : item.relation} → <strong>{item.to.symbol}</strong></p>
            <SourceLink location={item.from} repo={repo} revision={revision} />
            <span className="mx-1 text-muted-foreground" aria-hidden="true">→</span>
            <SourceLink location={item.to} repo={repo} revision={revision} />
          </div>}
          {item.kind === "commit" && <>
            <a href={`${githubRepo(repo)}/commit/${item.sha}`} target="_blank" rel="noreferrer"
              className="font-mono text-xs underline">{item.sha.slice(0, 10)}</a>
            <p className="break-words text-xs">{item.subject}</p>
            <p className="break-all font-mono text-xs text-muted-foreground">{item.paths.join(", ")}</p>
          </>}
        </div>
      </div>
    </li>)}
  </ol>;
}
