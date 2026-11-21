import { assembleContext, snapshotChanged } from "@/lib/explain/assemble-context";
import { generateClaims } from "@/lib/explain/generate";
import type { ChatEvent } from "@/lib/explain/types";
import { UnderstandingError } from "./error";
import { positiveId } from "./links";
import { findRepositoryById } from "./repository";

export async function chatRequest(request: Request) {
  if (!request.headers.get("content-type")?.match(/^application\/json(?:\s*;|$)/i)) {
    throw new UnderstandingError("Send an application/json request.", 415);
  }
  const reader = request.body?.getReader();
  let text = "";
  let size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let data: unknown;
  try {
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 24_000) throw new UnderstandingError("Chat request is too large.", 413);
        text += decoder.decode(value, { stream: true });
      }
    }
    data = JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof UnderstandingError) throw error;
    throw new UnderstandingError("Invalid chat JSON.", 400);
  } finally {
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
  if (!data || typeof data !== "object") throw new UnderstandingError("Invalid chat request.", 400);
  const { repoId, question, previous = [] } = data as { repoId?: unknown; question?: unknown; previous?: unknown };
  const id = typeof repoId === "number" ? positiveId(repoId) : undefined;
  const validText = (value: unknown): value is string => typeof value === "string" && value.length <= 1000 && !!value.trim();
  if (!id || !validText(question) || !Array.isArray(previous) || previous.length > 4 || !previous.every(validText)) {
    throw new UnderstandingError("Provide a repository ID, a question of up to 1,000 characters, and at most four previous questions.", 400);
  }
  return { repoId: id, question: question.trim(), previous: previous.map(value => value.trim()) };
}

export async function* answerChat(input: Awaited<ReturnType<typeof chatRequest>>, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const repo = await findRepositoryById(input.repoId);
  if (!repo) throw new UnderstandingError("Repository not found.", 404);
  if (!repo.analyzedRevision) throw new UnderstandingError("Ingest this repository to ask about its code.", 409);
  const evidence = await assembleContext(repo, { kind: "chat", ...input, signal });
  signal.throwIfAborted();
  const current = await findRepositoryById(repo.id);
  if (current?.analyzedRevision !== repo.analyzedRevision) throw snapshotChanged();
  yield { type: "context", revision: repo.analyzedRevision, evidence };
  if (evidence.some(item => item.kind === "source")) {
    for await (const claim of generateClaims({ kind: "chat", question: input.question, previous: input.previous, evidence }, undefined, signal)) {
      yield { type: "claim", claim };
    }
  }
  yield { type: "done" };
}
