import { redirect } from "next/navigation";
import { accountHref } from "@/lib/auth/links";
import { currentUser } from "@/lib/auth/session";
import { loadProfile } from "@/lib/profile/profile";
import { ProfileForm } from "./ProfileForm";

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const user = await currentUser();
  if (!user) redirect(accountHref("/profile"));
  const [profile, query] = await Promise.all([loadProfile(user.id), searchParams]);
  return <main className="mx-auto w-full max-w-xl space-y-5 px-4 py-10 sm:px-6">
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold tracking-tight">Skill profile</h1>
      <p className="text-sm text-muted-foreground">Your skill levels and known repository languages help estimate your fit for an issue.</p>
    </header>
    {query.saved === "1" && <p role="status" className="rounded-md border bg-muted px-3 py-2 text-sm">Profile saved.</p>}
    <ProfileForm key={JSON.stringify(profile ?? null)} profile={profile} />
  </main>;
}
