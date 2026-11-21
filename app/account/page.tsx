import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";
import { accountDestination, accountHref } from "@/lib/auth/links";
import { currentUser } from "@/lib/auth/session";
import { AccountForm } from "./AccountForm";

export default async function AccountPage({ searchParams }: {
  searchParams: Promise<{ mode?: string; next?: string }>;
}) {
  const [query, user] = await Promise.all([searchParams, currentUser()]);
  const next = accountDestination(query.next);
  if (user && typeof query.next === "string") redirect(next);
  const register = query.mode === "register";
  return <main className="mx-auto w-full max-w-md space-y-5 px-4 py-12 sm:px-6">
    <h1 className="text-3xl font-semibold tracking-tight">{user ? "Account" : register ? "Create an account" : "Sign in"}</h1>
    <div className="space-y-5 rounded-xl border bg-card p-5 sm:p-6">
      {user ? <>
        <p className="text-sm">Signed in as <strong>{user.username}</strong></p>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/profile" className="underline underline-offset-2">Edit profile</Link>
          <Link href="/contributions" className="underline underline-offset-2">View progress</Link>
        </div>
        <form action={signOut}><Button type="submit" variant="outline">Sign out</Button></form>
      </> : <>
        <AccountForm key={String(register)} mode={register ? "register" : "login"} next={next} />
        <Link href={accountHref(next, register ? undefined : "register")} className="block text-center text-sm underline underline-offset-2">
          {register ? "Already have an account? Sign in" : "Create a local account"}
        </Link>
      </>}
    </div>
  </main>;
}
