export const INLINE_BYTES = 3_000_000;
export const DOWNLOAD_BYTES = 20_000_000;

const types: Record<string, { extension: string; matches: (data: Buffer) => boolean }> = {
  "image/png": { extension: "png", matches: (b) => b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) },
  "image/jpeg": { extension: "jpg", matches: (b) => b.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) },
  "image/gif": { extension: "gif", matches: (b) => /^GIF8[79]a$/.test(b.toString("ascii", 0, 6)) },
  "image/webp": { extension: "webp", matches: (b) => riff(b, "WEBP") },
  "video/mp4": { extension: "mp4", matches: (b) => b.length >= 12 && b.toString("ascii", 4, 8) === "ftyp" },
  "audio/wav": { extension: "wav", matches: (b) => riff(b, "WAVE") },
};

export const uploadTypes = Object.keys(types);

function riff(bytes: Buffer, tag: string) {
  return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === tag;
}

export function allowedUrl(raw: string, allowed: string | undefined) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid media URL");
  }
  const hosts = (allowed ?? "").split(",").map((host) => host.trim().toLowerCase());
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash
    || !hosts.includes(url.hostname)) throw new Error("Media host is not enabled");
  return url;
}

export class BodyTooLarge extends Error {}

export async function readBytes(message: Request | Response, maximum: number) {
  if (Number(message.headers.get("content-length")) > maximum) {
    await message.body?.cancel();
    throw new BodyTooLarge();
  }
  if (!message.body) return Buffer.alloc(0);
  const reader = message.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(chunks, size);
      size += chunk.value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        throw new BodyTooLarge();
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
}

export function decodeBase64(text: string) {
  if (!text || text.length > (INLINE_BYTES / 3) * 4 || text.length % 4
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("Expected standard base64 up to 3 MB");
  const bytes = Buffer.from(text, "base64");
  if (bytes.toString("base64") !== text) throw new Error("Invalid base64");
  return bytes;
}

export function identifyFile(bytes: Buffer, declared?: string) {
  let contentType = declared?.split(";")[0]?.trim().toLowerCase();
  if (contentType === "audio/x-wav") contentType = "audio/wav";
  if (!contentType || contentType === "application/octet-stream") {
    contentType = uploadTypes.find((mime) => types[mime].matches(bytes));
  }
  const file = contentType && Object.hasOwn(types, contentType) ? types[contentType] : undefined;
  if (!contentType || !file?.matches(bytes)) throw new Error("Invalid or unsupported media format");
  return { contentType, extension: file.extension };
}
