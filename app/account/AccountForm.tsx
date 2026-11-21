"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { submitAccount } from "@/lib/auth/actions";

export function AccountForm({ mode, next }: { mode: "login" | "register"; next: string }) {
  const [error, action, pending] = useActionState(submitAccount.bind(null, mode, next), "");
  const [username, setUsername] = useState("");
  return <form action={action} className="space-y-4">
    <label className="block space-y-1.5 text-sm font-medium">
      <span>Username</span>
      <input name="username" value={username} onChange={event => setUsername(event.target.value)}
        autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3}
        maxLength={32} required className="block w-full rounded-md border bg-background px-3 py-2 font-normal" />
    </label>
    <label className="block space-y-1.5 text-sm font-medium">
      <span>Password</span>
      <input name="password" type="password" autoComplete={mode === "register" ? "new-password" : "current-password"}
        minLength={12} maxLength={128} required className="block w-full rounded-md border bg-background px-3 py-2 font-normal" />
    </label>
    {mode === "register" && <p className="text-xs text-muted-foreground">Use at least 12 characters for your password.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" disabled={pending} className="w-full">{pending ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}</Button>
  </form>;
}
