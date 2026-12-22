import path from "node:path";

export const API_BASE = (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");

/** Everything the studio writes: uploads, finished results and image jobs. */
export const DATA_DIR = path.resolve(process.env.STUDIO_DATA_DIR || "data");

export type MediaKind = "uploads" | "outputs";

export const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};
