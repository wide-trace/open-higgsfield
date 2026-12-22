import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { getProvider } from "@/generation/provider";
import { MIME_EXT } from "@/server/config";
import { saveFile } from "@/server/files";

const MAX_BYTES = 30 * 1024 * 1024;

export async function POST(request: Request): Promise<NextResponse> {
  if (getProvider() !== "openrouter") return new NextResponse(null, { status: 404 });
  /* Another website open in this browser must not be able to write here. */
  if (request.headers.get("sec-fetch-site") !== "same-origin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const file = (await request.formData()).get("file");
  const ext = file instanceof File && file.type !== "image/svg+xml" ? MIME_EXT[file.type] : undefined;
  if (!(file instanceof File) || !ext) {
    return NextResponse.json({ error: "That file type is not supported" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "The file is over 30 MB" }, { status: 413 });
  }
  const url = await saveFile("uploads", `${randomUUID()}.${ext}`, new Uint8Array(await file.arrayBuffer()));
  return NextResponse.json({ url });
}
