import { sql } from "drizzle-orm";
import type { ContributionStatus } from "@/lib/contributions/types";
import type { SkillLevel } from "@/lib/profile/types";
import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
  customType,
  check,
  jsonb,
} from "drizzle-orm/pg-core";

// ── Phase 0: discovered repos cache ──

export const discoveredRepos = pgTable(
  "discovered_repos",
  {
    id: serial("id").primaryKey(),
    owner: text("owner").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    stars: integer("stars").notNull().default(0),
    language: text("language"),
    lastPushedAt: timestamp("last_pushed_at"),
    goodFirstIssueCount: integer("good_first_issue_count")
      .notNull()
      .default(0),
    hasContributing: boolean("has_contributing").notNull().default(false),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("discovered_repos_owner_name_idx").on(t.owner, t.name)]
);

export type DiscoveredRepo = typeof discoveredRepos.$inferSelect;
export type NewDiscoveredRepo = typeof discoveredRepos.$inferInsert;

// ── Phase 1: ingested repos ──

export type RepoStatus = "pending" | "processing" | "ready" | "failed";

export const repos = pgTable(
  "repos",
  {
    id: serial("id").primaryKey(),
    owner: text("owner").notNull(),
    name: text("name").notNull(),
    defaultBranch: text("default_branch"),
    analyzedRevision: text("analyzed_revision"),
    issuesRefreshedAt: timestamp("issues_refreshed_at"),
    license: text("license"),
    stars: integer("stars").notNull().default(0),
    status: text("status").$type<RepoStatus>().notNull().default("pending"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("repos_owner_name_idx").on(t.owner, t.name)]
);

export type Repo = typeof repos.$inferSelect;

// ── Phase 1: repo files ──

export type FileClassification =
  | "source"
  | "test"
  | "doc"
  | "config"
  | "build"
  | "generated"
  | "asset"
  | "unknown";

export const repoFiles = pgTable(
  "repo_files",
  {
    id: serial("id").primaryKey(),
    repoId: integer("repo_id")
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    classification: text("classification")
      .$type<FileClassification>()
      .notNull(),
    size: integer("size"),
  },
  (t) => [uniqueIndex("repo_files_repo_id_path_idx").on(t.repoId, t.path)]
);

// ── Phase 1: jobs ──

export type JobStatus = "pending" | "running" | "done" | "failed";

export const jobs = pgTable("jobs", {
  id: serial("id").primaryKey(),
  repoId: integer("repo_id")
    .notNull()
    .references(() => repos.id, { onDelete: "cascade" }),
  type: text("type").notNull().default("ingest"),
  status: text("status").$type<JobStatus>().notNull().default("pending"),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type Job = typeof jobs.$inferSelect;

// ── Phase 3: parsed symbols ──

/**
 * The doc's Phase 3 enum is function | class | method | interface; `import` is
 * added because the same doc's goal text also says "extract … imports" and its
 * setup lists `import_statement`. Imports are stored as plain symbols (no
 * graph edges yet — that's Phase 4).
 */
export type SymbolType = "function" | "class" | "method" | "interface" | "import";

export const symbols = pgTable(
  "symbols",
  {
    id: serial("id").primaryKey(),
    repoId: integer("repo_id")
      .notNull()
      .references(() => repos.id, { onDelete: "cascade" }),
    fileId: integer("file_id")
      .notNull()
      .references(() => repoFiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").$type<SymbolType>().notNull(),
    lineStart: integer("line_start").notNull(),
    lineEnd: integer("line_end").notNull(),
    language: text("language").notNull().default("typescript"),
  },
  (t) => [
    index("symbols_repo_id_idx").on(t.repoId),
    index("symbols_file_id_idx").on(t.fileId),
  ]
);

export type SymbolRow = typeof symbols.$inferSelect;

// ── Phase 4: symbol graph edges ──

/**
 * Edge types follow the Phase 4 design doc exactly (`imports`, `calls`,
 * `extends`, `implements`, `tested_by`). Direction is from → to: the caller,
 * importer, class (for extends/implements), or test import (for tested_by)
 * points at the symbol it relates to. Both FKs cascade, so re-ingest (which
 * deletes all symbols for a repo) drops stale edges for free.
 */
export type SymbolEdgeType =
  | "imports"
  | "calls"
  | "extends"
  | "implements"
  | "tested_by";

export const symbolEdges = pgTable(
  "symbol_edges",
  {
    id: serial("id").primaryKey(),
    fromSymbolId: integer("from_symbol_id")
      .notNull()
      .references(() => symbols.id, { onDelete: "cascade" }),
    toSymbolId: integer("to_symbol_id")
      .notNull()
      .references(() => symbols.id, { onDelete: "cascade" }),
    edgeType: text("edge_type").$type<SymbolEdgeType>().notNull(),
  },
  (t) => [
    uniqueIndex("symbol_edges_unique_idx").on(
      t.fromSymbolId,
      t.toSymbolId,
      t.edgeType
    ),
    index("symbol_edges_to_idx").on(t.toSymbolId),
  ]
);
// Phase 5A: current retained snapshot and retrieval chunks. Old rows cascade
// with repo_files; revision identifies immutable Git source, not a branch name.
export const fileContents = pgTable("file_contents", {
  fileId: integer("file_id").primaryKey().references(() => repoFiles.id, { onDelete: "cascade" }),
  revision: text("revision").notNull(),
  contentHash: text("content_hash").notNull(),
  content: text("content").notNull(),
});

export const chunks = pgTable("chunks", {
  id: serial("id").primaryKey(),
  repoId: integer("repo_id").notNull().references(() => repos.id, { onDelete: "cascade" }),
  fileId: integer("file_id").notNull().references(() => repoFiles.id, { onDelete: "cascade" }),
  symbolId: integer("symbol_id").references(() => symbols.id, { onDelete: "cascade" }),
  sourceType: text("source_type").$type<"symbol" | "doc" | "source">().notNull(),
  revision: text("revision").notNull(),
  lineStart: integer("line_start").notNull(),
  lineEnd: integer("line_end").notNull(),
  content: text("content").notNull(),
}, (t) => [index("chunks_repo_id_idx").on(t.repoId)]);


// Dimensionless pgvector column supports explicitly isolated embedding profiles.
// Apply 0002_embeddings.sql before drizzle-kit push to enable the extension.
const embeddingVector = customType<{ data: number[]; driverData: string }>({
  dataType: () => "vector",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => JSON.parse(value),
});
export const chunkEmbeddings = pgTable("chunk_embeddings", {
  chunkId: integer("chunk_id").notNull().references(() => chunks.id, { onDelete: "cascade" }),
  profile: text("profile").notNull(),
  dimensions: integer("dimensions").notNull(),
  embedding: embeddingVector("embedding").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("chunk_embeddings_key").on(t.chunkId, t.profile),
  check("chunk_embeddings_dimensions", sql`vector_dims(${t.embedding}) = ${t.dimensions}`)]);


export const issues = pgTable("issues", {
  id: serial("id").primaryKey(),
  repoId: integer("repo_id").notNull().references(() => repos.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  labels: jsonb("labels").$type<string[]>().notNull(),
  // Missing from a complete open-issue refresh does not prove closed vs deleted.
  state: text("state").$type<"open" | "not_open">().notNull(),
  clarityScore: integer("clarity_score").notNull(),
  difficultyScore: integer("difficulty_score").notNull(),
  signals: jsonb("signals").$type<import("@/lib/scoring/difficulty").DifficultySignals>().notNull(),
  fetchedAt: timestamp("fetched_at").notNull(),
}, (t) => [uniqueIndex("issues_repo_number_idx").on(t.repoId, t.number), index("issues_repo_state_idx").on(t.repoId, t.state)]);

export const explanations = pgTable("explanations", {
  id: serial("id").primaryKey(),
  issueId: integer("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
  cacheKey: text("cache_key").notNull(),
  revision: text("revision").notNull(),
  content: jsonb("content").$type<import("@/lib/explain/types").Claim[]>().notNull(),
  evidence: jsonb("evidence").$type<import("@/lib/explain/types").Evidence[]>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("explanations_issue_cache_idx").on(t.issueId, t.cacheKey)]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("users_username_idx").on(t.username)]);

export const userSessions = pgTable("user_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("user_sessions_user_idx").on(t.userId), index("user_sessions_expiry_idx").on(t.expiresAt)]);

export const userProfiles = pgTable("user_profiles", {
  userId: integer("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  languages: jsonb("languages").$type<string[]>().notNull(),
  backendLevel: integer("backend_level").$type<SkillLevel>().notNull(),
  gitLevel: integer("git_level").$type<SkillLevel>().notNull(),
  openSourceLevel: integer("open_source_level").$type<SkillLevel>().notNull(),
}, (t) => [check("user_profiles_levels_check", sql`${t.backendLevel} BETWEEN 0 AND 3 AND ${t.gitLevel} BETWEEN 0 AND 3 AND ${t.openSourceLevel} BETWEEN 0 AND 3`)]);

export const contributions = pgTable("contributions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  repoId: integer("repo_id").notNull().references(() => repos.id, { onDelete: "cascade" }),
  issueNumber: integer("issue_number").notNull(),
  issueTitle: text("issue_title").notNull(),
  difficultyScore: integer("difficulty_score").notNull(),
  status: text("status").$type<ContributionStatus>().notNull().default("bookmarked"),
  notes: text("notes").notNull().default(""),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("contributions_user_issue_idx").on(t.userId, t.repoId, t.issueNumber),
  index("contributions_repo_idx").on(t.repoId),
  check("contributions_status_check", sql`${t.status} IN ('bookmarked', 'analyzing', 'in_progress', 'pr_opened', 'merged', 'abandoned')`),
  check("contributions_bounds_check", sql`${t.issueNumber} > 0 AND ${t.difficultyScore} BETWEEN 0 AND 100 AND length(${t.notes}) <= 4000 AND ${t.version} > 0`),
]);

export const prEvidence = pgTable("pr_evidence", {
  id: serial("id").primaryKey(),
  repoId: integer("repo_id").notNull().references(() => repos.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  fingerprint: text("fingerprint").notNull(),
  report: jsonb("report").$type<import("@/lib/issues/pr-evidence").PREvidence>().notNull(),
  fetchedAt: timestamp("fetched_at").notNull(),
}, (t) => [uniqueIndex("pr_evidence_repo_number_idx").on(t.repoId, t.number)]);

export const issuePRReviews = pgTable("issue_pr_reviews", {
  id: serial("id").primaryKey(),
  issueId: integer("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
  evidenceId: integer("evidence_id").notNull().references(() => prEvidence.id, { onDelete: "cascade" }),
  fingerprint: text("fingerprint").notNull(),
  report: jsonb("report").$type<import("@/lib/issues/pr-evidence").PREvidence>().notNull(),
  note: text("note").notNull(),
  reviewedAt: timestamp("reviewed_at").notNull(),
}, (t) => [uniqueIndex("issue_pr_reviews_pair_idx").on(t.issueId, t.evidenceId)]);
