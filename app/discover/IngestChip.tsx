"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Ingest link placed inside a repo card — triggers ingestion then navigates. */
export function IngestChip({ owner, name }: { owner: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    try {
      const response = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owner, name }),
      });
      if (!response.ok) throw new Error("Unable to queue ingestion");
      router.push(`/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to queue ingestion");
      setBusy(false);
    }
  }

  return (
    <button
      onClick={handle}
      disabled={busy}
      title={error ?? (busy ? "Queuing…" : "Ingest this repo")}
      className="shrink-0 text-xs rounded-md border border-primary/40 text-primary bg-primary/5 hover:bg-primary/15 px-2 py-1 transition-colors disabled:opacity-60"
    >
      {error ? "Retry" : busy ? "…" : "Ingest"}
    </button>
  );
}