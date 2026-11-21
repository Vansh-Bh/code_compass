import type { SkillProfile } from "@/lib/profile/types";

/** A heuristic fit estimate from self-reported skills and indexed difficulty. */
export function scoreFit(profile: SkillProfile, difficulty: number, repositoryLanguage?: string | null) {
  const readiness = (4 * profile.backendLevel + 3 * profile.gitLevel + 3 * profile.openSourceLevel) * 100 / 30;
  const familiar = repositoryLanguage && profile.languages.length
    ? profile.languages.some(language => language.toLowerCase() === repositoryLanguage.toLowerCase())
    : null;
  const languageAdjustment = familiar === null ? 0 : familiar ? 8 : -8;
  return Math.max(0, Math.min(100, Math.round(65 + (readiness - difficulty) * 0.55 + languageAdjustment)));
}
