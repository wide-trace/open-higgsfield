import { readAuthConfig, resourceMetadata } from "@/mcp/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    return Response.json(resourceMetadata(readAuthConfig()), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
