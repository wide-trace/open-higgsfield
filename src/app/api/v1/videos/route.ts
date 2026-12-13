import { authorizeApiRequest, unauthorized } from "@/generation/api-auth";
import { ensureApiJobsTable, listApiJobs } from "@/generation/api-db";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!authorizeApiRequest(request)) return unauthorized();
  try {
    await ensureApiJobsTable();
    const url = new URL(request.url);
    const rawLimit = Number(url.searchParams.get("limit") ?? "20");
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 20;
    const jobs = await listApiJobs(limit);
    return Response.json({ videos: jobs });
  } catch (error) {
    return Response.json({ error: { code: "history_unavailable", message: error instanceof Error ? error.message : "Unable to read history." } }, { status: 500 });
  }
}
