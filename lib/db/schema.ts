import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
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