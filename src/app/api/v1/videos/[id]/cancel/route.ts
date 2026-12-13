import { authorizeApiRequest, unauthorized } from "@/generation/api-auth";
import { ensureApiJobsTable, getApiJob, updateApiJob } from "@/generation/api-db";
import { createPlatformClient } from "@/generation/platform";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!authorizeApiRequest(request)) return unauthorized();
  try {
    const { id } = await context.params;
    await ensureApiJobsTable();
    const job = await getApiJob(id);
    if (!job) return Response.json({ error: { code: "not_found", message: "Video job not found." } }, { status: 404 });
    const apiKey = process.env.HF_API_KEY;
    if (!apiKey) throw new Error("HF_API_KEY is not configured.");
    const client = createPlatformClient({ apiKey, baseUrl: process.env.HF_API_BASE_URL || "https://api.higgsfield.ai" });
    await client.cancel(job.providerRequestId);
    await updateApiJob(id, { status: "canceled" });
    return Response.json({ id, request_id: job.providerRequestId, status: "canceled" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to cancel request.";
    const status = typeof error === "object" && error && "status" in error ? Number((error as { status: unknown }).status) : 502;
    return Response.json({ error: { code: "cancel_failed", message } }, { status: status >= 400 && status < 600 ? status : 502 });
  }
}
