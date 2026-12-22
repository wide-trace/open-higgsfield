import { readFile } from "node:fs/promises";

import { getProvider } from "@/generation/provider";
import { filePath, mimeOf, SAFE_NAME } from "@/server/files";

export async function GET(request: Request, ctx: { params: Promise<{ kind: string; name: string }> }) {
  const { kind, name } = await ctx.params;
  if (getProvider() !== "openrouter") return new Response(null, { status: 404 });
  if ((kind !== "uploads" && kind !== "outputs") || !SAFE_NAME.test(name) || name.endsWith(".json")) {
    return new Response(null, { status: 404 });
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath(kind, name));
  } catch {
    return new Response(null, { status: 404 });
  }
  const headers: Record<string, string> = {
    "Content-Type": mimeOf(name),
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    /* An SVG opened on its own must not run scripts on this origin. */
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (range) {
    const from = Number(range[1]);
    const to = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
    if (from <= to) {
      headers["Content-Range"] = `bytes ${from}-${to}/${bytes.length}`;
      return new Response(new Uint8Array(bytes.subarray(from, to + 1)), { status: 206, headers });
    }
  }
  return new Response(new Uint8Array(bytes), { headers });
}
