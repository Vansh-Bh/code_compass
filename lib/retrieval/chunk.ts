/** Exact line slices, capped at 80 lines / 8 KiB per chunk. A line longer
 * than the byte cap is omitted rather than truncated into misleading evidence. */
export function chunkLines(content: string, lineStart = 1, lineEnd = content.split("\n").length) {
  const lines = content.split("\n");
  const result: { content: string; lineStart: number; lineEnd: number }[] = [];
  let start = lineStart;
  let parts: string[] = [];
  function flush() {
    if (parts.some((line) => line.trim())) result.push({ content: parts.join("\n"), lineStart: start, lineEnd: start + parts.length - 1 });
    parts = [];
  }
  for (let n = lineStart; n <= Math.min(lineEnd, lines.length); n++) {
    const line = lines[n - 1];
    if (Buffer.byteLength(line) > 8192) { flush(); start = n + 1; continue; }
    if (parts.length >= 80 || Buffer.byteLength([...parts, line].join("\n")) > 8192) { flush(); start = n; }
    parts.push(line);
  }
  flush();
  return result;
}
