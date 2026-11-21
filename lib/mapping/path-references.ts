const referencePattern = /https?:\/\/[^\s<>)`\]]+|(?<![\w./@-])(?:\.\/)?(?:[\w.-]+\/)*[\w.-]+\.[A-Za-z0-9][A-Za-z0-9_-]*(?![\w/-]|\.[\w.-])/gi;
const directoryQualifier = /^[`'"]?\s+(?:file\s+)?(?:in|under|within)\s+[`'"]?((?:\.\/)?[\w-][\w.-]*(?:\/[\w.-]+)*)/i;

export function issuePathReferences(
  issue: { title: string; body: string | null },
  repo: { owner: string; name: string; defaultBranch: string | null },
): string[] {
  const references = new Set<string>();
  const add = (value: string) => {
    const candidate = value.replace(/^\.\//, "");
    if (candidate.length <= 300 && !candidate.includes("\0")
      && candidate.split("/").every(part => part && part !== "." && part !== "..")) {
      references.add(value);
    }
  };
  for (const part of [issue.title.slice(0, 1000), issue.body?.slice(0, 8000) ?? ""]) {
    for (const match of part.matchAll(referencePattern)) {
      const [raw] = match;
      if (!/^https?:/i.test(raw)) {
        if (!raw.includes("/")) {
          const directory = part.slice(match.index + raw.length).match(directoryQualifier)?.[1];
          if (directory) {
            const segments = directory.replace(/^\.\//, "").replace(/\.+$/, "").split("/");
            if (segments.length > 1 && segments[0].toLowerCase() === repo.name.toLowerCase()) segments.shift();
            add(`./${segments.join("/")}/${raw}`);
          }
        }
        add(raw);
        continue;
      }
      try {
        const url = new URL(raw.replace(/[.,]+$/, ""));
        // Documentation repositories sometimes use their public hostname as
        // the repository name and publish Markdown at the same path as HTML.
        if (url.hostname === repo.name.toLowerCase() && url.pathname.endsWith(".html")) {
          add(`.${decodeURIComponent(url.pathname).replace(/\.html$/, ".md")}`);
          continue;
        }
        const [owner, name, mode, ...segments] = url.pathname.slice(1).split("/").map(decodeURIComponent);
        if (url.hostname !== "github.com" || owner?.toLowerCase() !== repo.owner.toLowerCase()
          || name?.toLowerCase() !== repo.name.toLowerCase() || mode !== "blob") continue;
        const ref = /^[a-f0-9]{40}$/i.test(segments[0] ?? "") ? segments[0] : repo.defaultBranch;
        if (!ref) continue;
        const prefix = ref.split("/");
        if (prefix.every((segment, index) => segments[index] === segment)) add(`./${segments.slice(prefix.length).join("/")}`);
      } catch {
        // Malformed URLs contribute no path hints.
      }
    }
  }
  return [...references].slice(0, 24);
}

export function matchPathReferences(references: string[], inventory: string[]): Map<string, string> {
  const paths = new Set(inventory);
  const byBasename = new Map<string, string | null>();
  for (const path of paths) {
    const basename = path.slice(path.lastIndexOf("/") + 1);
    byBasename.set(basename, byBasename.has(basename) ? null : path);
  }
  const matches = new Map<string, string>();
  for (const reference of references) {
    const exact = reference.replace(/^\.\//, "");
    const path = reference.includes("/") ? (paths.has(exact) ? exact : undefined) : byBasename.get(reference);
    if (path && !matches.has(path)) matches.set(path, reference);
  }
  return matches;
}
