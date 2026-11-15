"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/** Polls a job's status and refreshes the page when it reaches a terminal state. */
export function JobPoller({ jobId }: { jobId: number }) {
  const router = useRouter();
  const [status, setStatus] = useState("pending");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const res = await fetch(`/api/jobs/${jobId}/status`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (cancelled) return;

        const jobStatus = data.job?.status;
        setStatus(jobStatus);
        setError(null);
        if (jobStatus === "done" || jobStatus === "failed") {
          // Refresh the server component to show the final state.
          router.refresh();
          return;
        }
        // Job still pending/running — keep polling.
        setTimeout(poll, 2000);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Polling error");
        setTimeout(poll, 4000);
      }
    }

    poll();
    return () => {
      cancelled = true;
    };
  }, [jobId, router]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 text-muted-foreground">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-muted border-t-primary" />
        <span>{status === "pending" ? "Queued for analysis…" : "Analyzing repository…"}</span>
      </div>
      {error && <p className="text-sm text-destructive">Status error: {error}</p>}
    </div>
  );
}