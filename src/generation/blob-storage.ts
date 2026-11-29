import { randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { ServiceConfigurationError } from "./service-errors";

export function publicBlobUploader(prefix: "mcp" | "rest") {
  return async (filename: string, bytes: Buffer, contentType: string) => {
    const token = process.env.MCP_BLOB_READ_WRITE_TOKEN;
    if (!token) throw new ServiceConfigurationError("Media storage is not configured");
    try {
      const { url } = await put(prefix + "/" + randomUUID() + "/" + filename, bytes, {
        access: "public",
        token,
        contentType,
        abortSignal: AbortSignal.timeout(25_000),
      });
      return { url };
    } catch {
      throw new ServiceConfigurationError("Unable to save the media file");
    }
  };
}
