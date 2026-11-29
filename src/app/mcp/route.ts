import { randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { createMcpHandler } from "@/mcp/transport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handle = createMcpHandler(async (filename, bytes, contentType) => {
  const token = process.env.MCP_BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error("Media storage is not configured");
  try {
    const { url } = await put("mcp/" + randomUUID() + "/" + filename, bytes, {
      access: "public",
      token,
      contentType,
      abortSignal: AbortSignal.timeout(25_000),
    });
    return { url };
  } catch {
    throw new Error("Unable to save the media file");
  }
});

export { handle as POST, handle as GET, handle as DELETE };
