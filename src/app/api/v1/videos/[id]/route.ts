import { authorizeApiRequest, unauthorized } from "@/generation/api-auth";
import { ensureApiJobsTable, getApiJob, updateApiJob } from "@/generation/api-db";
import { createPlatformClient } from "@/generation/platform";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!authorizeApiRequest(request)) return unauthorized();
  try {
    const { id } = await context.params;
    await ensureApiJobsTable();
    const job = await getApiJob(id);
    if (!job) return Response.json({ error: { code: "not_found", message: "Video job not found." } }, { status: 404 });
    const apiKey = process.env.HF_API_KEY;
    if (!apiKey) throw new Error("HF_API_KEY is not configured.");
    const client = createPlatformClient({ apiKey, baseUrl: process.env.HF_API_BASE_URL || "https://api.higgsfield.ai" });
    const current = await client.status(job.providerRequestId);
    const terminal = ["completed", "failed", "nsfw", "canceled"].includes(current.status);
    const output = current.video ? { video: current.video } : current.images ? { images: current.images } : null;
    if (current.status !== job.status || terminal) {
      await updateApiJob(id, { status: current.status, output, error: current.error });
    }
    return Response.json({
      id: job.id, request_id: job.providerRequestId, model: job.model,
      status: current.status, output, error: current.error ?? null,
      created_at: job.createdAt, updated_at: job.updatedAt,
    });
  } catch (error) {
    return Response.json({ error: { code: "status_check_failed", message: error instanceof Error ? error.message : "Unable to check status." } }, { status: 502 });
  }
}
