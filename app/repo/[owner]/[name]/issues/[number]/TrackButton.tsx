"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { trackContribution } from "@/lib/contributions/actions";

export function TrackButton({ issueId }: { issueId: number }) {
  const [error, action, pending] = useActionState(trackContribution.bind(null, issueId), "");
  return <form action={action} className="flex flex-wrap items-center gap-2">
    <Button size="sm" type="submit" disabled={pending}>{pending ? "Tracking…" : "Track this issue"}</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}
