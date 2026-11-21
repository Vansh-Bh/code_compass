"use client";

import { useState, useTransition, type SubmitEvent } from "react";
import { Button } from "@/components/ui/button";
import type { ReviewChange } from "@/lib/issues/edit-pr-review";
import { MAX_REVIEW_NOTE_LENGTH } from "@/lib/issues/review-note";

export function ReviewControls({ note, changeReviewAction }: {
  note: string;
  changeReviewAction: (change: ReviewChange) => Promise<string | null>;
}) {
  const [mode, setMode] = useState<"edit" | "retract" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || pending) return;
    const change: ReviewChange = mode === "edit"
      ? { type: "edit", note: String(new FormData(event.currentTarget).get("note") ?? "") }
      : { type: "retract" };
    setError(null);
    startTransition(async () => {
      try {
        const message = await changeReviewAction(change);
        if (message) setError(message);
        else setMode(null);
      } catch {
        setError("Unable to update the review. Try again.");
      }
    });
  }

  if (!mode) return <div className="flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="outline" onClick={() => setMode("edit")}>Edit note</Button>
    <Button type="button" size="sm" variant="ghost" onClick={() => setMode("retract")}>Retract association</Button>
  </div>;

  return <form onSubmit={submit} className="space-y-2">
    {mode === "edit" ? <label className="block space-y-1">
      <span className="font-medium">Review note</span>
      <textarea name="note" rows={3} required maxLength={MAX_REVIEW_NOTE_LENGTH} defaultValue={note}
        disabled={pending} className="block w-full rounded-md border bg-background p-2" />
    </label> : <p>Retract this association? The saved PR evidence will remain available.</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" size="sm" disabled={pending} variant={mode === "retract" ? "destructive" : "default"}>
        {pending ? (mode === "edit" ? "Saving…" : "Retracting…") : (mode === "edit" ? "Save note" : "Confirm retraction")}
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { setMode(null); setError(null); }}>Cancel</Button>
    </div>
  </form>;
}
