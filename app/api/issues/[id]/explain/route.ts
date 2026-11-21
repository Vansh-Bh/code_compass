import { explainIssue } from "@/lib/explain/explanation";
import { understandingErrorResponse } from "@/lib/understanding/error";
import { positiveId } from "@/lib/understanding/links";

export const maxDuration = 150;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = positiveId((await params).id);
  if (!id) return Response.json({ error: "Invalid issue ID." }, { status: 400 });
  try {
    return Response.json(await explainIssue(id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return understandingErrorResponse(error);
  }
}
