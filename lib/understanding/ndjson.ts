/** Parse bounded newline-delimited JSON regardless of transport chunk boundaries. */
export async function* readNdjson(stream: ReadableStream<Uint8Array>, maxBytes: number): AsyncGenerator<unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      total += value?.byteLength ?? 0;
      if (total > maxBytes) throw new Error("Stream exceeded its size limit");
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) yield JSON.parse(line);
      }
      if (done) break;
    }
    if (pending.trim()) yield JSON.parse(pending);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
