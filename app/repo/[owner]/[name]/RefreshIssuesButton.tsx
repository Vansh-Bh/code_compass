"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { issueRefreshRequest } from "@/lib/issues/request";

export function RefreshIssuesButton(repo: { repoId?: number; owner?: string; name?: string }) {
  const router = useRouter();
  const params = useParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function refresh() {
    setBusy(true); setError(null);
    try {
      const target = issueRefreshRequest(repo, params);
      const response = await fetch("/api/issues/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(target) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? `Unable to refresh issues (HTTP ${response.status}). Try again.`);
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to refresh issues"); }
    finally { setBusy(false); }
  }
  return <div className="space-y-2">
    <Button onClick={refresh} disabled={busy} variant="outline">{busy ? "Refreshing issues…" : "Refresh issues"}</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
