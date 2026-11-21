export const skillLevels = [0, 1, 2, 3] as const;
export type SkillLevel = typeof skillLevels[number];
export const skillLabels = ["New to it", "Learning", "Comfortable", "Advanced"];

export type SkillProfile = {
  languages: string[];
  backendLevel: SkillLevel;
  gitLevel: SkillLevel;
  openSourceLevel: SkillLevel;
};
