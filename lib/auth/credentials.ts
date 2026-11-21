import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export function parseCredentials(username: unknown, password: unknown) {
  if (typeof username !== "string" || typeof password !== "string") return;
  const normalized = username.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(normalized) || password.length < 12 || password.length > 128) return;
  return { username: normalized, password };
}

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt-v1:${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, encoded?: string) {
  const stored = encoded?.match(/^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{64})$/);
  // Run the same derivation for unknown usernames.
  const candidate = await derive(password, stored ? Buffer.from(stored[1], "hex") : Buffer.alloc(16));
  const expected = stored ? Buffer.from(stored[2], "hex") : Buffer.alloc(32);
  return timingSafeEqual(candidate, expected) && Boolean(stored);
}
