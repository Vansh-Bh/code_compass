import { cookies } from "next/headers";
import { cache } from "react";
import { createSession, revokeSession, sessionUser } from "./identity";

const name = "codecompass_session";

export const currentUser = cache(async () => sessionUser((await cookies()).get(name)?.value));

export async function signInUser(userId: number) {
  const store = await cookies();
  const { token, expires } = await createSession(userId, store.get(name)?.value);
  store.set(name, token, { expires, httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
}

export async function signOutUser() {
  const store = await cookies();
  await revokeSession(store.get(name)?.value);
  store.delete(name);
}
