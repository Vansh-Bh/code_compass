/** Keep only complete source lines so the displayed range and text agree. */
export function excerpt(content: string, start: number, maxLines = 18, maxChars = 1600, terms: string[] = []) {
  const lines = content.split("\n");
  let focus = lines.findIndex(line => line.trim() && line.length <= maxChars);
  if (focus < 0) return;
  let score = 0;
  if (terms.length) lines.forEach((line, index) => {
    if (line.length > maxChars) return;
    const words = new Set(line.toLowerCase().match(/[\p{L}_][\p{L}\p{N}_]*/gu));
    const matches = terms.filter(term => words.has(term)).length;
    if (matches > score) {
      focus = index;
      score = matches;
    }
  });
  let first = focus;
  let size = lines[focus].length + 1;
  while (score && first > 0 && focus - first < Math.min(4, maxLines - 1)
    && size + lines[first - 1].length <= maxChars) {
    size += lines[--first].length + 1;
  }
  const selected: string[] = [];
  size = 0;
  for (const line of lines.slice(first, first + maxLines)) {
    if (size + line.length > maxChars) break;
    selected.push(line);
    size += line.length + 1;
  }
  return { lineStart: start + first, lineEnd: start + first + selected.length - 1, text: selected.join("\n") };
}
