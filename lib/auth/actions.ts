"use server";

import { redirect } from "next/navigation";
import { parseCredentials } from "./credentials";
import { authenticateAccount, registerAccount } from "./identity";
import { accountDestination } from "./links";
import { signInUser, signOutUser } from "./session";

export async function submitAccount(mode: "login" | "register", next: string, _state: string, form: FormData): Promise<string> {
  const credentials = parseCredentials(form.get("username"), form.get("password"));
  if (!credentials) return "Use a username of 3–32 letters, numbers, underscores or hyphens and a password of 12–128 characters.";
  let user;
  if (mode === "register") {
    user = await registerAccount(credentials.username, credentials.password);
    if (!user) return "That username is already in use.";
  } else {
    user = await authenticateAccount(credentials.username, credentials.password);
    if (!user) return "Username or password is incorrect.";
  }
  await signInUser(user.id);
  redirect(accountDestination(next));
}

export async function signOut() {
  await signOutUser();
  redirect("/account");
}
