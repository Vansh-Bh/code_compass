"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { accountHref } from "@/lib/auth/links";
import { currentUser } from "@/lib/auth/session";
import { positiveId } from "@/lib/understanding/links";
import { contributionEdits, removeContribution, trackIssue, updateContribution } from "./contributions";
import { maxNotesLength } from "./types";

export async function trackContribution(issueId: number) {
  const user = await currentUser();
  if (!user) return "Sign in again to track this issue.";
  if (!positiveId(issueId) || !await trackIssue(user.id, issueId)) return "This cached issue is unavailable.";
  revalidatePath("/contributions");
  refresh();
  return "";
}

export async function editContribution(id: number, version: number, _state: string, form: FormData) {
  const user = await currentUser();
  if (!user) redirect(accountHref("/contributions"));
  const values = contributionEdits(form);
  if (!values) return `Choose a valid status and enter up to ${maxNotesLength.toLocaleString()} characters of notes.`;
  if (!positiveId(id) || !positiveId(version) || !await updateContribution(user.id, id, version, values)) {
    return "This entry is unavailable or has changed. Reload before saving again.";
  }
  revalidatePath("/contributions");
  return "";
}

export async function deleteContribution(id: number, version: number) {
  const user = await currentUser();
  if (!user) redirect(accountHref("/contributions"));
  if (!positiveId(id) || !positiveId(version) || !await removeContribution(user.id, id, version)) {
    return "This entry is unavailable or has changed. Reload before removing it.";
  }
  revalidatePath("/contributions");
  return "";
}
