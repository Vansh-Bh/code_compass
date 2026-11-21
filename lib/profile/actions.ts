"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { accountHref } from "@/lib/auth/links";
import { currentUser } from "@/lib/auth/session";
import { parseProfile, removeProfile, saveProfile } from "./profile";

export async function submitProfile(_state: string, form: FormData) {
  const user = await currentUser();
  if (!user) redirect(accountHref("/profile"));
  const profile = parseProfile(form);
  if (!profile) return "Choose a valid skill level for each field and enter up to 20 comma-separated language names.";
  await saveProfile(user.id, profile);
  revalidatePath("/profile");
  redirect("/profile?saved=1");
}

export async function deleteProfile() {
  const user = await currentUser();
  if (!user) redirect(accountHref("/profile"));
  await removeProfile(user.id);
  revalidatePath("/profile");
  redirect("/profile");
}
