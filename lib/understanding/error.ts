export class UnderstandingError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function understandingErrorResponse(error: unknown) {
  const headers = { "Cache-Control": "no-store" };
  if (error instanceof UnderstandingError) return Response.json({ error: error.message }, { status: error.status, headers });
  console.error("[understanding] Request failed");
  return Response.json({ error: "Could not load code intelligence. Check the server and try again." }, { status: 500, headers });
}
