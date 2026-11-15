import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkLines } from "../lib/retrieval/chunk";

test("windows preserve exact lines, blank sections, CRLF and UTF-8 size caps", () => {
  const content = Array.from({ length: 190 }, (_, i) => `line ${i + 1}`).join("\n");
  const chunks = chunkLines(content);
  assert.deepEqual(chunks.map((c) => [c.lineStart, c.lineEnd]), [[1, 80], [81, 160], [161, 190]]);
  assert.equal(chunks.map((c) => c.content).join("\n"), content);
  assert.deepEqual(chunkLines("a\r\n\r\nb", 2, 3), [{ content: "\r\nb", lineStart: 2, lineEnd: 3 }]);
  assert.deepEqual(chunkLines("\n \n"), []);
  const long = `before\n${"界".repeat(3000)}\nafter`;
  assert.deepEqual(chunkLines(long).map((c) => [c.content, c.lineStart]), [["before", 1], ["after", 3]]);
});
