import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { users, userSessions } from "@/lib/db/schema";
import { hashPassword, parseCredentials, verifyPassword } from "./credentials";

const sessionDuration = 30 * 24 * 60 * 60 * 1000;
const userFields = { id: users.id, username: users.username };

function sessionHash(token?: string) {
  if (token && /^[a-f0-9]{64}$/.test(token)) return createHash("sha256").update(token).digest("hex");
}

export async function registerAccount(username: string, password: string) {
  const credentials = parseCredentials(username, password);
  if (!credentials) return;
  const passwordHash = await hashPassword(credentials.password);
  const [user] = await db.insert(users).values({ username: credentials.username, passwordHash })
    .onConflictDoNothing({ target: users.username }).returning(userFields);
  return user;
}

export async function authenticateAccount(username: string, password: string) {
  const credentials = parseCredentials(username, password);
  if (!credentials) return;
  const [user] = await db.select({ ...userFields, passwordHash: users.passwordHash })
    .from(users).where(eq(users.username, credentials.username));
  if (await verifyPassword(credentials.password, user?.passwordHash) && user) {
    return { id: user.id, username: user.username };
  }
}

export async function createSession(userId: number, previousToken?: string) {
  const token = randomBytes(32).toString("hex");
  const tokenHash = sessionHash(token)!;
  const previous = sessionHash(previousToken);
  const now = new Date();
  const expires = new Date(now.getTime() + sessionDuration);
  await db.transaction(async tx => {
    await tx.delete(userSessions).where(lte(userSessions.expiresAt, now));
    if (previous) await tx.delete(userSessions).where(eq(userSessions.tokenHash, previous));
    await tx.insert(userSessions).values({ tokenHash, userId, expiresAt: expires });
  });
  return { token, expires };
}

export async function sessionUser(token?: string) {
  const tokenHash = sessionHash(token);
  if (!tokenHash) return;
  const [user] = await db.select(userFields).from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(and(eq(userSessions.tokenHash, tokenHash), gt(userSessions.expiresAt, new Date())));
  return user;
}

export async function revokeSession(token?: string) {
  const tokenHash = sessionHash(token);
  if (tokenHash) await db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash));
}
