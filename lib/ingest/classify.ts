import type { FileClassification } from "@/lib/db/schema";

export interface ClassificationResult {
  classification: FileClassification;
  skip: boolean;
}

// Path segments marking build/test output or dependency dirs we never store.
const SKIP_SEGMENTS = [
  "node_modules",
  "vendor",
  "dist",
  "build",
  ".next",
  ".cache",
  ".git",
  ".turbo",
  "__pycache__",
];

const GENERATED_EXTENSIONS = new Set([
  ".min.js",
  ".min.css",
  ".map",
  ".lock",
]);

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".bmp", ".webp", ".svg",
  ".woff", ".woff2", ".ttf", ".eot", ".otf",
  ".pdf", ".mp3", ".mp4", ".avi", ".mov", ".webm",
  ".zip", ".gz", ".tar", ".7z", ".rar",
]);

const DOC_EXTENSIONS = new Set([".md", ".mdx", ".txt", ".rst", ".adoc"]);

const TEST_PATTERNS = [
  /\.(test|spec)\./,
  /^test(s)?\//,
  /\/test(s)?\//,
  /^__tests__\//,
  /\/__tests__\//,
];

const CONFIG_PATTERNS = [
  /^package\.json$/,
  /^tsconfig/,
  /\.(json|json5|jsonc)$/,
  /\.ya?ml$/,
  /\.toml$/,
  /^\.env/,
  /^\.npmrc$/,
  /^\.nvmrc$/,
  /^\.editorconfig$/,
  /^\.gitignore$/,
  /^\.dockerignore$/,
  /^\.prettierrc/,
  /^\.eslintrc/,
  /^Makefile$/,
  /^Dockerfile$/,
  /^Gemfile$/,
  /^Cargo\.toml$/,
  /^pyproject\.toml$/,
  /^go\.mod$/,
  /^go\.sum$/,
];

/**
 * Classify a file path into a bucket using cheap path/extension heuristics.
 * Returns `skip: true` for files we don't want to persist (dependency output).
 */
export function classifyFile(filePath: string, _size?: number): ClassificationResult {
  const segments = filePath.split("/");
  const last = segments[segments.length - 1];
  const lower = filePath.toLowerCase();

  // Skip anything inside a generated/build dir, or any dot-dir other than
  // config files we explicitly match later.
  if (segments.some((seg) => SKIP_SEGMENTS.includes(seg))) {
    return { classification: "generated", skip: true };
  }

  // Hidden files/dirs are config (e.g. .github, .vscode) unless generated.
  const basename = lower.split("/").pop() ?? "";

  // Test files first — order matters (e.g. foo.test.ts is a test, not source).
  if (TEST_PATTERNS.some((p) => p.test(lower))) {
    return { classification: "test", skip: false };
  }

  if (GENERATED_EXTENSIONS.has(lower.match(/\.[a-z0-9.]+$/)?.[0] ?? "")) {
    return { classification: "generated", skip: true };
  }

  // Binary assets.
  const ext = "." + (lower.match(/\.([a-z0-9]+)$/)?.[1] ?? "");
  if (BINARY_EXTENSIONS.has(ext)) {
    return { classification: "asset", skip: false };
  }
  if (ext === ".svg") {
    return { classification: "asset", skip: false };
  }

  // Docs.
  if (DOC_EXTENSIONS.has(ext)) {
    return { classification: "doc", skip: false };
  }

  // Contribution / license docs by filename.
  if (/^(license|copying|changelog|contributing|authors|readme|code_of_conduct)/i.test(basename)) {
    return { classification: "doc", skip: false };
  }

  // Config files.
  if (CONFIG_PATTERNS.some((p) => p.test(lower))) {
    return { classification: "config", skip: false };
  }

  // Dotfiles that aren't matched above are config.
  if (segments.some((seg) => seg.startsWith(".") && seg !== "." && seg !== "..")) {
    return { classification: "config", skip: false };
  }

  // Empty or unrecognized extensions — treat as unknown rather than source.
  if (ext === "." || ext === "") {
    return { classification: "unknown", skip: false };
  }

  return { classification: "source", skip: false };
}