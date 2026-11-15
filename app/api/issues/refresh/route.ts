import { IssueRefreshError, refreshIssues } from "@/lib/issues/refresh";

export const maxDuration = 120;
export async function POST(request: Request) {
  let body;
  try { body = await request.json(); }
  catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Provide repoId or owner and name" }, { status: 400 });
  if ("repoId" in body && ("owner" in body || "name" in body)) return Response.json({ error: "Provide either repoId or owner and name" }, { status: 400 });
  const target = "repoId" in body ? body.repoId : { owner: body.owner, name: body.name };
  if ("repoId" in body && (!Number.isSafeInteger(target) || target <= 0 || target > 2147483647)) return Response.json({ error: "repoId must be a positive integer" }, { status: 400 });
  try { return Response.json(await refreshIssues(target)); }
  catch (error) {
    if (error instanceof IssueRefreshError) return Response.json({ error: error.message }, { status: error.status });
    console.error("[issues] refresh failed", error);
    return Response.json({ error: "Issue refresh failed. Previous data was preserved; check the server log and GitHub credentials, then retry." }, { status: 502 });
  }
}
