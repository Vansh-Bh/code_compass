"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { deleteContribution, editContribution } from "@/lib/contributions/actions";
import { contributionStatuses, contributionStatusLabels, maxNotesLength, type ContributionStatus } from "@/lib/contributions/types";

export function ContributionEditor({ id, version, status, notes }: {
  id: number; version: number; status: ContributionStatus; notes: string;
}) {
  const [error, save, saving] = useActionState(editContribution.bind(null, id, version), "");
  const [deleteError, remove, removing] = useActionState(deleteContribution.bind(null, id, version), "");
  const [selected, setSelected] = useState(status);
  const [draft, setDraft] = useState(notes);

  return <div className="space-y-3">
    <form action={save} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[11rem_minmax(0,1fr)]">
        <label className="block space-y-1 text-sm font-medium">
          <span>Status</span>
          <select name="status" value={selected} onChange={event => setSelected(event.target.value as ContributionStatus)}
            className="block w-full rounded-md border bg-background px-2.5 py-2 font-normal">
            {contributionStatuses.map(value => <option key={value} value={value}>{contributionStatusLabels[value]}</option>)}
          </select>
        </label>
        <label className="block space-y-1 text-sm font-medium">
          <span>Private notes</span>
          <textarea name="notes" rows={3} value={draft} onChange={event => setDraft(event.target.value)} maxLength={maxNotesLength}
            className="block w-full resize-y rounded-md border bg-background px-2.5 py-2 font-normal" />
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button size="sm" type="submit" disabled={saving || removing || (selected === status && draft === notes)}>
        {saving ? "Saving…" : "Save changes"}
      </Button>
    </form>
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">Remove tracked issue</summary>
      <form action={remove} className="mt-2 space-y-2">
        {deleteError && <p role="alert" className="text-destructive">{deleteError}</p>}
        <Button size="sm" type="submit" variant="destructive" disabled={saving || removing}>
          {removing ? "Removing…" : "Confirm removal"}
        </Button>
      </form>
    </details>
  </div>;
}
