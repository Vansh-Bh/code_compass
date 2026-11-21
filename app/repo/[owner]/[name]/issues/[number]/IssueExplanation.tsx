"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ClaimText, EvidenceList } from "@/components/understanding/Evidence";
import { explanationSections, type Explanation } from "@/lib/explain/types";

export function IssueExplanation({ issueId, repo }: { issueId: number; repo: { owner: string; name: string } }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Explanation>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/issues/${issueId}/explain`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load the explanation.");
        if (!controller.signal.aborted) setResult(data);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load the explanation.");
      }
    }
    void load();
    return () => controller.abort();
  }, [issueId, attempt]);

  if (error) return <section className="rounded-xl border bg-card p-5 space-y-3" aria-label="Issue explanation">
    <p role="alert" className="text-sm text-destructive">{error}</p>
    <Button variant="outline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Try again</Button>
  </section>;
  if (!result) return <p role="status" className="rounded-xl border bg-card px-5 py-4 text-sm text-muted-foreground">
    Loading a cited explanation. The first request can take a moment while Ollama runs.
  </p>;

  const steps = result.claims.filter(claim => claim.section === "learn" || claim.section === "start");
  const checklist = steps.length ? steps : result.evidence.filter(item => item.kind === "source").slice(0, 3).map(item => ({
    section: "start" as const, text: `Read the indexed excerpt in ${item.path}.`, citations: [item.id],
  }));
  return <section aria-labelledby="explanation-heading" className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
    <div className="min-w-0 space-y-6">
      <h2 id="explanation-heading" className="text-xl font-semibold">Issue explanation</h2>
      {!result.claims.length && <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
        The indexed evidence was insufficient to explain this issue.
      </p>}
      {Object.entries(explanationSections).map(([section, title]) => {
        if (section === "learn" || section === "start") return null;
        const claims = result.claims.filter(claim => claim.section === section);
        return claims.length > 0 && <div key={section} className="space-y-2">
          <h3 className="font-semibold">{title}</h3>
          <ul className="space-y-2 text-sm leading-6">{claims.map((claim, index) =>
            <li key={index}><ClaimText claim={claim} prefix="issue-evidence" /></li>)}</ul>
        </div>;
      })}
      {checklist.length > 0 && <div className="rounded-xl border bg-card p-5 space-y-3">
        <h3 className="font-semibold">Onboarding checklist</h3>
        <ul className="space-y-3">{checklist.map((claim, index) =>
          <li key={index} className="flex items-start gap-3 text-sm leading-6">
            <input id={`issue-step-${index}`} type="checkbox" className="mt-1.5 size-4 shrink-0 accent-foreground"
              aria-label={claim.text} />
            <div><ClaimText claim={claim} prefix="issue-evidence" /></div>
          </li>)}</ul>
      </div>}
    </div>
    {result.evidence.length > 0 && <aside className="min-w-0 space-y-3">
      <div>
        <h2 className="font-semibold">Indexed evidence</h2>
        <p className="text-xs text-muted-foreground">Revision <code title={result.revision}>{result.revision.slice(0, 12)}</code></p>
      </div>
      <EvidenceList evidence={result.evidence} repo={repo} revision={result.revision} prefix="issue-evidence" />
    </aside>}
  </section>;
}
