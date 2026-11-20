import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { parseIssue, parseIssuePage, type GitHubIssue, type IssuePage } from "@/lib/issues/types";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * Singleton MCP client for the official GitHub MCP server
 * (`ghcr.io/github/github-mcp-server`, the standalone binary, v1.12.x).
 *
 * The server is spawned once over stdio and kept for the lifetime of this
 * process. Every GitHub call in Phases 0–1 goes through these typed wrappers —
 * the only exception is the binary repo tarball download in the ingestion
 * pipeline, which the MCP server has no tool for, and the rare REST fallback
 * inside `getRepository` (see its doc comment).
 */

/* -------------------------------------------------------------------------
 * Types — these mirror what the existing call sites already consume, so the
 * transport swap leaves every downstream schema / route / UI unchanged.
 * ----------------------------------------------------------------------- */

/** A GitHub repository as returned by the MCP `search_repositories` tool. */
export interface RepoSearchItem {
  owner: { login: string };
  name: string;
  full_name: string;
  description: string | null;
  stargazers_count: number;
  language: string | null;
  pushed_at: string | null;
  default_branch: string | null;
  license: { spdx_id: string } | null;
}

export type IssueItem = IssuePage["issues"][number];

export interface PullRequestItem {
  number: number;
  title: string;
  state: string | null;
  body: string | null;
}

/** Metadata the ingestion route persists on a repo (`/repos/{owner}/{name}`). */
export interface RepoMetadata {
  defaultBranch: string | null;
  license: string | null;
  stars: number;
}

const GITHUB_REST_API = "https://api.github.com";

/**
 * Decide how to spawn the GitHub MCP server.
 *
 * Priority:
 *   1. `GITHUB_MCP_COMMAND` + `GITHUB_MCP_ARGS`  — full override.
 *   2. `GITHUB_MCP_BINARY` or `./bin/github-mcp-server` if the file exists.
 *   3. Docker (`ghcr.io/github/github-mcp-server`).
 *
 * The token is injected into the child env as `GITHUB_PERSONAL_ACCESS_TOKEN`
 * (single source of truth: the existing `GITHUB_TOKEN` in `.env.local`).
 */
function serverInvocation(): { command: string; args: string[] } {
  if (process.env.GITHUB_MCP_COMMAND || process.env.GITHUB_MCP_ARGS) {
    if (!process.env.GITHUB_MCP_COMMAND || !process.env.GITHUB_MCP_ARGS) {
      throw new Error(
        "GITHUB_MCP_COMMAND and GITHUB_MCP_ARGS must be set together"
      );
    }
    return {
      command: process.env.GITHUB_MCP_COMMAND,
      args: process.env.GITHUB_MCP_ARGS.split(/\s+/).filter(Boolean),
    };
  }

  const binary = process.env.GITHUB_MCP_BINARY
    ? path.resolve(process.env.GITHUB_MCP_BINARY)
    : path.resolve(process.cwd(), "bin", "github-mcp-server");

  const logFile = process.env.GITHUB_MCP_LOG_FILE
    ? path.resolve(process.env.GITHUB_MCP_LOG_FILE)
    : path.resolve(process.cwd(), ".runtime", "github-mcp-commands.log");

  // --enable-command-logging writes every MCP request/response to the log
  // file, which is how you confirm calls are now going through MCP.
  const baseArgs = ["--enable-command-logging", "--log-file", logFile];

  if (existsSync(binary)) {
    return { command: binary, args: ["stdio", ...baseArgs] };
  }

  return {
    command: "docker",
    args: [
      "run",
      "-i",
      "--rm",
      "-e",
      "GITHUB_PERSONAL_ACCESS_TOKEN",
      "ghcr.io/github/github-mcp-server",
      "stdio",
      ...baseArgs,
    ],
  };
}

export class GitHubMCPClient {
  private client: Client | undefined;
  private transport: StdioClientTransport | undefined;
  private connecting: Promise<void> | undefined;

  /** Release the stdio child when a standalone worker stops. */
  async close(): Promise<void> {
    try { await this.client?.close(); }
    finally {
      await this.transport?.close();
      this.client = undefined;
      this.transport = undefined;
      this.connecting = undefined;
    }
  }

  private log(...parts: unknown[]): void {
    console.log("[mcp]", ...parts);
  }

  /** Lazy, singleton connect — the server process is spawned exactly once. */
  private async connect(): Promise<void> {
    const token = process.env.GITHUB_TOKEN;
    if (!token) {
      throw new Error(
        "GITHUB_TOKEN is not set. The GitHub MCP server requires it (mapped to GITHUB_PERSONAL_ACCESS_TOKEN)."
      );
    }

    // The server writes its command log relative to --log-file.
    await fs
      .mkdir(path.resolve(process.cwd(), ".runtime"), { recursive: true })
      .catch(() => {});

    const { command, args } = serverInvocation();
    this.transport = new StdioClientTransport({
      command,
      args,
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: token },
    });
    this.client = new Client(
      { name: "codecompass", version: "1.0.0" },
      { capabilities: {} }
    );

    try {
      await this.client.connect(this.transport);
    } catch (err) {
      throw new Error(
        `Failed to start the GitHub MCP server (${command} ${args.join(" ")}): ${
          err instanceof Error ? err.message : err
        }. Run scripts/download-github-mcp-server.sh (or see README, Phase 2).`
      );
    }
    this.log(`connected to github-mcp-server via ${command} (pid ${this.transport.pid})`);
  }

  private ready(): Promise<void> {
    if (!this.connecting) {
      this.connecting = this.connect().catch((err) => {
        this.connecting = undefined; // allow a later retry
        throw err;
      });
    }
    return this.connecting;
  }

  /**
   * Call an MCP tool and return its parsed result. The GitHub MCP server
   * returns JSON text blocks; an `isError` response surfaces as a thrown
   * Error, matching the existing `!res.ok` bail-outs at the call sites.
   */
  private async callTool<T>(
    name: string,
    args: Record<string, unknown>,
    timeout = 60000
  ): Promise<T> {
    await this.ready();
    this.log(name, JSON.stringify(args));
    const result = await this.client!.callTool({ name, arguments: args }, undefined, { timeout });
    const content = result.content as Array<{ type: string; text?: string }>;
    const text = content
      .map((block) => (block.type === "text" && block.text ? block.text : ""))
      .join("\n");

    let parsed: unknown = text;
    const trimmed = text.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        parsed = JSON.parse(text);
      } catch {
        // not JSON after all — keep the raw text
      }
    }

    if (result.isError) {
      const message =
        typeof parsed === "string" ? parsed : JSON.stringify(parsed);
      throw new Error(`${name} failed: ${message}`);
    }
    return parsed as T;
  }

  /**
   * GET /search/repositories → MCP `search_repositories`.
   * Returns GitHub-REST-shaped items (`minimal_output: false`) so the existing
   * candidate mapping in `lib/github/discover.ts` keeps working unchanged.
   */
  async searchRepositories(
    query: string,
    opts: {
      sort?: string;
      order?: string;
      page?: number;
      perPage?: number;
    } = {}
  ): Promise<{ totalCount: number; items: RepoSearchItem[] }> {
    const res = await this.callTool<{
      total_count?: number;
      items?: RepoSearchItem[];
    }>("search_repositories", {
      query,
      ...(opts.sort && { sort: opts.sort }),
      ...(opts.order && { order: opts.order }),
      ...(opts.page ? { page: opts.page } : {}),
      ...(opts.perPage ? { perPage: opts.perPage } : {}),
      minimal_output: false,
    });
    return {
      totalCount: res.total_count ?? res.items?.length ?? 0,
      items: res.items ?? [],
    };
  }

  /**
   * Issues for a repo → MCP `list_issues`.
   * Uses cursor pagination under the hood (the server rejects the `page`
   * param when filters are applied); `totalCount` is what the good-first-issue
   * counter reads.
   */
  async getIssues(
    owner: string,
    repo: string,
    opts: {
      state?: string;
      labels?: string[];
      perPage?: number;
      after?: string;
      orderBy?: string;
      direction?: string;
    } = {}
  ): Promise<IssuePage> {
    const args: Record<string, unknown> = { owner, repo };
    if (opts.state) args.state = opts.state;
    if (opts.labels?.length) args.labels = opts.labels;
    if (opts.perPage) args.perPage = opts.perPage;
    if (opts.after) args.after = opts.after;
    if (opts.orderBy) args.orderBy = opts.orderBy;
    if (opts.direction) args.direction = opts.direction;

    return parseIssuePage(await this.callTool<unknown>("list_issues", args, 20000));
  }

  async getIssue(owner: string, repo: string, number: number): Promise<GitHubIssue> {
    const response = await this.callTool<Record<string, unknown>>("issue_read", {
      owner, repo, issue_number: number, method: "get",
    }, 20000);
    const issue = parseIssue(response);
    if (issue.number !== number || response.pull_request != null) {
      throw new Error("GitHub returned a different issue or a pull request");
    }
    return issue;
  }

  /**
   * Pull requests for a repo → MCP `list_pull_requests`. Wrapper provided for
   * the phase's tool surface; no current call site uses it yet.
   */
  async getPullRequests(
    owner: string,
    repo: string,
    opts: {
      state?: string;
      sort?: string;
      direction?: string;
      page?: number;
      perPage?: number;
    } = {}
  ): Promise<PullRequestItem[]> {
    const args: Record<string, unknown> = { owner, repo };
    if (opts.state) args.state = opts.state;
    if (opts.sort) args.sort = opts.sort;
    if (opts.direction) args.direction = opts.direction;
    if (opts.page) args.page = opts.page;
    if (opts.perPage) args.perPage = opts.perPage;

    const res = await this.callTool<PullRequestItem[]>("list_pull_requests", args);
    return Array.isArray(res) ? res : [];
  }

  /** Raw responses are validated by the PR evidence collector. */
  async readPullRequest(owner: string, repo: string, pullNumber: number, method: "get" | "get_files", page = 1): Promise<unknown> {
    return this.callTool("pull_request_read", { owner, repo, pullNumber, method, page, perPage: 100 }, 20000);
  }

  /**
   * GET /repos/{owner}/{repo}/contents/{path} → MCP `get_file_contents`.
   * A missing file surfaces as an MCP error, which maps to `{ ok: false }`.
   */
  async getFileContents(
    owner: string,
    repo: string,
    filePath: string
  ): Promise<{ ok: boolean; content?: string }> {
    try {
      const text = await this.callTool<string>("get_file_contents", {
        owner,
        repo,
        path: filePath,
      });
      return { ok: true, content: typeof text === "string" ? text : undefined };
    } catch {
      return { ok: false };
    }
  }

  /**
   * Repo metadata (`defaultBranch`, `license`, `stars`) for the ingest route.
   *
   * The GitHub MCP server (v1.12.x) no longer exposes a `get_repository` tool,
   * and its `search_repositories` rejects the `repo:` qualifier for non-owner
   * repos, so we resolve via a name+owner search and take the exact
   * `full_name` match when the search index has it. When it doesn't (search
   * does not reliably index arbitrary repos), we fall back to a single raw
   * REST `/repos/{owner}/{name}` call to keep ingestion identical. The
   * fallback is rare and clearly logged; remove it once the MCP server offers
   * a first-class repo-metadata tool.
   */
  async getRepository(owner: string, name: string): Promise<RepoMetadata> {
    try {
      const res = await this.callTool<{ items?: RepoSearchItem[] }>(
        "search_repositories",
        { query: `${name} user:${owner}`, perPage: 20, minimal_output: false }
      );
      const exact = (res.items ?? []).find(
        (r) => r.full_name?.toLowerCase() === `${owner}/${name}`.toLowerCase()
      );
      if (exact) {
        this.log(`getRepository(${owner}/${name}) resolved via search_repositories`);
        return {
          defaultBranch: exact.default_branch ?? null,
          license: exact.license?.spdx_id ?? null,
          stars: exact.stargazers_count ?? 0,
        };
      }
    } catch {
      // fall through to the REST fallback below
    }

    this.log(
      `getRepository(${owner}/${name}) — MCP search missed; falling back to raw REST /repos/{owner}/{name}`
    );
    const res = await fetch(`${GITHUB_REST_API}/repos/${owner}/${name}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(process.env.GITHUB_TOKEN
          ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
          : {}),
      },
    });
    if (!res.ok) {
      throw new Error(`GitHub returned ${res.status} for ${owner}/${name}`);
    }
    const data = (await res.json()) as {
      default_branch?: string | null;
      license?: { spdx_id?: string } | null;
      stargazers_count?: number;
    };
    return {
      defaultBranch: data.default_branch ?? null,
      license: data.license?.spdx_id ?? null,
      stars: data.stargazers_count ?? 0,
    };
  }
}

/** Process-wide singleton — connect once, reuse for every request. */
export const github = new GitHubMCPClient();
