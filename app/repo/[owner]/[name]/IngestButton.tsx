"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

interface IngestButtonProps {
  owner: string;
  name: string;
  /** Pass `true` to force re-ingestion of an already-ingested repo. */
  force?: boolean;
  /** Alternate label text (default: "Ingest this repo"). */
  label?: string;
}

export function IngestButton({ owner, name, force, label }: IngestButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleIngest() {
    setLoading(true);
    setError(null);
    try {
      const url = force ? "/api/ingest?force=true" : "/api/ingest";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owner, name }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? `HTTP ${res.status}`);
      }
      // The endpoint runs synchronously, so refresh to show the result.
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unknown error");
      setLoading(false);
    }
  }

  return (
    <div>
      <Button onClick={handleIngest} disabled={loading} variant={force ? "outline" : undefined}>
        {loading ? "Ingesting…" : (label ?? "Ingest this repo")}
      </Button>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
    </div>
  );
}