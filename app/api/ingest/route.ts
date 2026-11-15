import { enqueueIngestion } from "@/lib/ingest/queue";

export async function POST(request: Request) {
  let body;
  try { body = await request.json(); }
  catch { return Response.json({ error: "invalid JSON" }, { status: 400 }); }
  const owner = typeof body?.owner === "string" ? body.owner.trim().toLowerCase() : "";
  const name = typeof body?.name === "string" ? body.name.trim().toLowerCase() : "";
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38})$/.test(owner) || !/^[a-z0-9_.-]{1,100}$/.test(name) || [".", ".."].includes(name)) {
    return Response.json({ error: "valid owner and name are required" }, { status: 400 });
  }
  try {
    const result = await enqueueIngestion(owner, name, new URL(request.url).searchParams.get("force") === "true");
    return Response.json(result, { status: result.job && ["pending", "running"].includes(result.job.status) ? 202 : 200 });
  } catch (error) {
    console.error("[ingest] enqueue failed", error);
    return Response.json({ error: "Unable to enqueue ingestion" }, { status: 500 });
  }
}
