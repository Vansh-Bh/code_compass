import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { discoveredRepos, userProfiles } from "@/lib/db/schema";
import { skillLevels, type SkillLevel, type SkillProfile } from "./types";

export function parseProfile(form: FormData): SkillProfile | undefined {
  const entries = form.get("languages");
  const level = (name: string): SkillLevel | undefined => {
    const raw = form.get(name);
    return skillLevels.find(value => String(value) === raw);
  };
  const backendLevel = level("backendLevel");
  const gitLevel = level("gitLevel");
  const openSourceLevel = level("openSourceLevel");
  if (typeof entries !== "string" || entries.length > 500 || backendLevel === undefined || gitLevel === undefined || openSourceLevel === undefined) return;
  const languages = new Map<string, string>();
  for (const language of entries.split(",").map(value => value.trim()).filter(Boolean)) {
    if (!/^[\p{L}\p{N}+.#/ -]{1,24}$/u.test(language) || !/[\p{L}\p{N}]/u.test(language)) return;
    if (!languages.has(language.toLowerCase())) languages.set(language.toLowerCase(), language);
  }
  if (languages.size > 20) return;
  return { languages: [...languages.values()], backendLevel, gitLevel, openSourceLevel };
}

export async function loadProfile(userId: number) {
  const [profile] = await db.select({
    languages: userProfiles.languages, backendLevel: userProfiles.backendLevel,
    gitLevel: userProfiles.gitLevel, openSourceLevel: userProfiles.openSourceLevel,
  }).from(userProfiles).where(eq(userProfiles.userId, userId));
  return profile;
}

export async function saveProfile(userId: number, profile: SkillProfile) {
  await db.insert(userProfiles).values({ userId, ...profile })
    .onConflictDoUpdate({ target: userProfiles.userId, set: profile });
}

export async function removeProfile(userId: number) {
  await db.delete(userProfiles).where(eq(userProfiles.userId, userId));
}

export async function repositoryLanguage(owner: string, name: string) {
  const [repo] = await db.select({ language: discoveredRepos.language }).from(discoveredRepos)
    .where(sql`lower(${discoveredRepos.owner}) = ${owner.toLowerCase()} AND lower(${discoveredRepos.name}) = ${name.toLowerCase()}`)
    .orderBy(sql`${discoveredRepos.fetchedAt} DESC`, discoveredRepos.id)
    .limit(1);
  return repo?.language;
}
