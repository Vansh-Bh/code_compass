"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { deleteProfile, submitProfile } from "@/lib/profile/actions";
import { skillLabels, skillLevels, type SkillProfile } from "@/lib/profile/types";

const fields = [
  { name: "backendLevel", label: "Backend development" },
  { name: "gitLevel", label: "Git" },
  { name: "openSourceLevel", label: "Open-source contributions" },
] as const;

export function ProfileForm({ profile }: { profile?: SkillProfile }) {
  const [error, action, pending] = useActionState(submitProfile, "");
  const [languages, setLanguages] = useState(profile?.languages.join(", ") ?? "");
  const [levels, setLevels] = useState({
    backendLevel: profile?.backendLevel ?? 0,
    gitLevel: profile?.gitLevel ?? 0,
    openSourceLevel: profile?.openSourceLevel ?? 0,
  });
  return <div className="space-y-4">
    <form action={action} className="space-y-4 rounded-xl border bg-card p-5 sm:p-6">
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Languages</span>
        <input name="languages" value={languages} onChange={event => setLanguages(event.target.value)} placeholder="TypeScript, Python, Go"
          aria-describedby="languages-hint" maxLength={500} className="block w-full rounded-md border bg-background px-3 py-2 font-normal" />
        <span id="languages-hint" className="block text-xs font-normal text-muted-foreground">Separate language names with commas.</span>
      </label>
      {fields.map(({ name, label }) => <label key={name} className="block space-y-1.5 text-sm font-medium">
        <span>{label}</span>
        <select name={name} value={levels[name]} onChange={event => setLevels({ ...levels, [name]: Number(event.target.value) })}
          className="block w-full rounded-md border bg-background px-3 py-2 font-normal">
          {skillLevels.map(level => <option value={level} key={level}>{skillLabels[level]}</option>)}
        </select>
      </label>)}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save profile"}</Button>
    </form>
    {profile && <details className="rounded-lg border p-4 text-sm">
      <summary className="cursor-pointer text-muted-foreground">Remove skill profile</summary>
      <form action={deleteProfile} className="mt-3">
        <Button type="submit" variant="destructive" size="sm">Confirm removal</Button>
      </form>
    </details>}
  </div>;
}
