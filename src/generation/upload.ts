import { put } from "@vercel/blob/client";

import type { Provider } from "./provider";

let provider: Provider = "platform";

export function setUploadProvider(next: Provider): void {
  provider = next;
}

export async function uploadMedia(file: File): Promise<{ url: string }> {
  if (provider === "openrouter") return uploadLocal(file);
  const res = await fetch("/api/blob", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "blob.generate-client-token",
      payload: { pathname: file.name, clientPayload: null, multipart: false },
    }),
  });
  if (!res.ok) throw new Error("Failed to retrieve the client token");
  const { clientToken, pathname } = (await res.json()) as {
    clientToken?: unknown;
    pathname?: unknown;
  };
  if (typeof clientToken !== "string" || typeof pathname !== "string") {
    throw new Error("Failed to retrieve the client token");
  }
  const blob = await put(pathname, file, { access: "public", token: clientToken });
  return { url: blob.url };
}

/* OpenRouter cannot fetch from this machine, so the file is kept on disk here
   and inlined into the request when it is sent. */
async function uploadLocal(file: File): Promise<{ url: string }> {
  const form = new FormData();
  form.set("file", file);
  const res = await fetch("/api/upload", { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !body?.url) throw new Error(body?.error ?? "Upload failed");
  return { url: body.url };
}
