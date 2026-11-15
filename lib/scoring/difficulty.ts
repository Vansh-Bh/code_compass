export interface DifficultySignals {
  version: "heuristic-v1";
  clarityReasons: string[];
  difficultyReasons: string[];
  referencedFiles: string[];
  confidence: "low";
}

/** Observable text/label signals, not an LLM judgment or calibrated estimate. */
export function scoreDifficulty(issue: { body: string | null; labels: { name: string }[] }) {
  const body = issue.body ?? "";
  const labels = issue.labels.map((label) => label.name.toLowerCase().trim());
  const clarityReasons: string[] = [], difficultyReasons = ["Neutral starting estimate: 50"];
  let clarityScore = 0, difficultyScore = 50;
  if (body.trim().length >= 100) { clarityScore += 20; clarityReasons.push("Description has at least 100 characters (+20)"); }
  if (/steps to reproduce|reproduction|reproduce|repro steps/i.test(body)) { clarityScore += 30; clarityReasons.push("Reproduction detail mentioned (+30)"); }
  if (/expected/i.test(body) && /actual|observed/i.test(body)) { clarityScore += 30; clarityReasons.push("Expected and actual behavior mentioned (+30)"); }
  const referencedFiles = [...new Set(body.match(/(?:[\w@.-]+\/)*[\w.-]+\.(?:tsx?|jsx?|py|go|rs|java|sql|vue|svelte|json|md|css)\b/g) ?? [])].slice(0, 50);
  if (referencedFiles.length || /```[\s\S]+?```/.test(body)) { clarityScore += 20; clarityReasons.push("File reference or fenced code present (+20)"); }
  if (labels.some((label) => ["good first issue", "beginner", "easy", "first-timers-only"].includes(label))) { difficultyScore -= 20; difficultyReasons.push("Beginner label (-20)"); }
  if (labels.some((label) => ["documentation", "docs"].includes(label))) { difficultyScore -= 10; difficultyReasons.push("Documentation label (-10)"); }
  if (labels.some((label) => ["complex", "hard", "breaking change", "architecture"].includes(label))) { difficultyScore += 25; difficultyReasons.push("Complexity label (+25)"); }
  if (referencedFiles.length >= 4) { difficultyScore += 15; difficultyReasons.push("At least four distinct file references (+15; not verified affected files)"); }
  if (clarityScore < 30) { difficultyScore += 10; difficultyReasons.push("Limited description structure (+10 uncertainty)"); }
  const signals: DifficultySignals = { version: "heuristic-v1", clarityReasons, difficultyReasons, referencedFiles, confidence: "low" };
  return { clarityScore, difficultyScore: Math.max(0, Math.min(100, difficultyScore)), signals };
}
