"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ClaimText, EvidenceList } from "@/components/understanding/Evidence";
import type { ChatEvent, Claim, Evidence } from "@/lib/explain/types";
import { readNdjson } from "@/lib/understanding/ndjson";

type Turn = {
  question: string;
  claims: Claim[];
  evidence: Evidence[];
  revision?: string;
  status: "pending" | "done" | "stopped" | "error";
  error?: string;
};

export function RepositoryChat({ repo }: { repo: { id: number; owner: string; name: string } }) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const nextId = useRef(0);
  const active = useRef<AbortController | null>(null);
  const lastTurn = useRef<HTMLLIElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => { if (turns.length > 1) lastTurn.current?.scrollIntoView({ block: "start" }); }, [turns.length]);

  const pending = turns.at(-1)?.status === "pending";
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const id = nextId.current++;
    const previous = turns.filter(turn => turn.status === "done").slice(-4).map(turn => turn.question);
    setQuestion("");
    setTurns(list => [...list, { question: text, status: "pending", claims: [], evidence: [] }]);
    const update = (apply: (turn: Turn) => Turn) => setTurns(list => list.map((turn, index) => index === id ? apply(turn) : turn));
    try {
      const response = await fetch("/api/chat", {
        method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoId: repo.id, question: text, previous }),
      });
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error || "Could not start the answer.");
      }
      let done = false;
      for await (const message of readNdjson(response.body, 128 * 1024)) {
        const updateEvent = message as ChatEvent;
        switch (updateEvent.type) {
          case "context":
            update(turn => ({ ...turn, evidence: updateEvent.evidence, revision: updateEvent.revision }));
            break;
          case "claim":
            update(turn => ({ ...turn, claims: [...turn.claims, updateEvent.claim] }));
            break;
          case "error":
            throw new Error(updateEvent.message);
          case "done":
            done = true;
            break;
        }
        if (done) break;
      }
      if (!done) throw new Error("The answer was interrupted. Ask again to retry.");
      update(turn => ({ ...turn, status: "done" }));
    } catch (failure) {
      if (controller.signal.aborted) update(turn => ({ ...turn, status: "stopped" }));
      else update(turn => ({ ...turn, status: "error", error: failure instanceof Error ? failure.message : "Could not answer." }));
    } finally {
      active.current = null;
    }
  }

  return <div className="space-y-6">
    {turns.length > 0 && <ol aria-label="Conversation" className="space-y-6">
      {turns.map((turn, index) => <li key={index} ref={index === turns.length - 1 ? lastTurn : undefined}
        className="scroll-mt-4 rounded-xl border bg-card">
        <p className="whitespace-pre-wrap break-words border-b bg-muted/40 px-4 py-3 text-sm font-medium sm:px-5">{turn.question}</p>
        <div className="space-y-4 px-4 py-4 sm:px-5">
          <div aria-live="polite" className="space-y-3 text-sm leading-6">
            {turn.claims.map((claim, claimIndex) =>
              <p key={claimIndex}><ClaimText claim={claim} prefix={`chat-${index}`} /></p>)}
            {turn.status === "pending" && <p className="text-muted-foreground">{turn.revision ? "Checking the indexed evidence…" : "Finding relevant code…"}</p>}
            {turn.status === "done" && !turn.claims.length && <p className="text-muted-foreground">The indexed evidence does not answer this question.</p>}
            {turn.status === "stopped" && <p className="text-muted-foreground">Answer stopped.</p>}
            {turn.error && <p role="alert" className="text-destructive">{turn.error}</p>}
          </div>
          {turn.revision && turn.evidence.length > 0 && <div className="space-y-2">
            <p className="text-xs font-medium">Indexed evidence · <code title={turn.revision}>{turn.revision.slice(0, 12)}</code></p>
            <EvidenceList evidence={turn.evidence} repo={repo} revision={turn.revision} prefix={`chat-${index}`} />
          </div>}
        </div>
      </li>)}
    </ol>}
    <form onSubmit={send} className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
      <label htmlFor="code-question" className="block text-sm font-medium">Question</label>
      <textarea id="code-question" value={question} onChange={event => setQuestion(event.target.value)} rows={3}
        maxLength={1000} placeholder="Where does an ingestion job get processed?"
        className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm leading-6" required />
      <div className="flex items-center justify-end gap-3">
        {pending && <Button type="button" variant="outline" onClick={() => active.current?.abort()}>Stop</Button>}
        <Button type="submit" disabled={pending || !question.trim()}>Ask CodeCompass</Button>
      </div>
    </form>
  </div>;
}
