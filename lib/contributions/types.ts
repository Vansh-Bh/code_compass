export const contributionStatuses = ["bookmarked", "analyzing", "in_progress", "pr_opened", "merged", "abandoned"] as const;
export type ContributionStatus = typeof contributionStatuses[number];

export const contributionStatusLabels: Record<ContributionStatus, string> = {
  bookmarked: "Bookmarked",
  analyzing: "Analyzing",
  in_progress: "In progress",
  pr_opened: "PR opened",
  merged: "Merged",
  abandoned: "Abandoned",
};

export const maxNotesLength = 4000;
