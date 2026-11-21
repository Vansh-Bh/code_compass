export type SourceLocation = { path: string; lineStart: number; lineEnd: number };
export type Evidence =
  | (SourceLocation & { id: string; kind: "source"; text: string; symbol?: string })
  | { id: string; kind: "relationship"; from: SourceLocation & { symbol: string }; to: SourceLocation & { symbol: string }; relation: string }
  | { id: string; kind: "commit"; sha: string; subject: string; paths: string[] };

export const explanationSections = {
  meaning: "What the issue reports",
  location: "Where to look",
  codePath: "How the code connects",
  relevance: "Why these files matter",
  learn: "What to read first",
  start: "Where to start",
} as const;

export type Section = keyof typeof explanationSections | "answer";
export type Claim = { section: Section; text: string; citations: string[] };
export type Explanation = { revision: string; claims: Claim[]; evidence: Evidence[] };

export type ChatEvent =
  | { type: "context"; revision: string; evidence: Evidence[] }
  | { type: "claim"; claim: Claim }
  | { type: "done" }
  | { type: "error"; message: string };
