import { publicBlobUploader } from "@/generation/blob-storage";
import { createMcpHandler } from "@/mcp/transport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handle = createMcpHandler(publicBlobUploader("mcp"));

export { handle as POST, handle as GET, handle as DELETE };
