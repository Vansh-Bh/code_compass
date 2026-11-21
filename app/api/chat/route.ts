import { answerChat, chatRequest } from "@/lib/understanding/chat";
import { UnderstandingError, understandingErrorResponse } from "@/lib/understanding/error";

export const maxDuration = 150;

export async function POST(request: Request) {
  const abort = new AbortController();
  const signal = AbortSignal.any([request.signal, abort.signal]);
  try {
    const input = await chatRequest(request);
    const answer = answerChat(input, signal);
    const first = await answer.next(); // Validate the repository and snapshot before sending HTTP 200.
    const encoder = new TextEncoder();
    const encode = (value: unknown) => encoder.encode(JSON.stringify(value) + "\n");
    const stream = new ReadableStream({
      start(controller) {
        if (!first.done) controller.enqueue(encode(first.value));
      },
      async pull(controller) {
        try {
          const next = await answer.next();
          if (abort.signal.aborted) return;
          if (next.done) controller.close();
          else controller.enqueue(encode(next.value));
        } catch (error) {
          if (abort.signal.aborted) return;
          if (!signal.aborted) {
            const message = error instanceof UnderstandingError ? error.message : "Could not finish the answer. Try again.";
            controller.enqueue(encode({ type: "error", message }));
          }
          controller.close();
        }
      },
      async cancel() {
        abort.abort();
        await answer.return(undefined);
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no" },
    });
  } catch (error) {
    return understandingErrorResponse(error);
  }
}
