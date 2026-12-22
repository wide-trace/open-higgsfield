import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { DATA_DIR, MIME_EXT, type MediaKind } from "./config";

/** Plain file names only: nothing with a separator ever reaches the disk. */
export const SAFE_NAME = /^[A-Za-z0-9_-]{1,120}\.[a-z0-9]{2,4}$/;

export function filePath(kind: MediaKind, name: string): string {
  if (!SAFE_NAME.test(name)) throw new Error("Invalid file name");
  return path.join(DATA_DIR, kind, name);
}

export function mimeOf(name: string): string {
  const ext = name.slice(name.lastIndexOf(".") + 1);
  return Object.keys(MIME_EXT).find((mime) => MIME_EXT[mime] === ext) ?? "application/octet-stream";
}

/** Writes beside the target and renames, so a half file is never served. */
export async function saveFile(kind: MediaKind, name: string, bytes: Uint8Array | string): Promise<string> {
  const target = filePath(kind, name);
  await mkdir(path.dirname(target), { recursive: true });
  const partial = `${target}.${randomUUID()}.part`;
  await writeFile(partial, bytes);
  await rename(partial, target);
  return `/media/${kind}/${name}`;
}

/** A local /media/ URL becomes a data URL, since OpenRouter cannot reach this PC. */
export async function inlineMedia(url: string): Promise<string> {
  const match = /^\/media\/(uploads|outputs)\/([^/?#]+)$/.exec(url);
  if (!match) throw new Error("Attach a file uploaded or generated in this studio");
  const [, kind, name] = match;
  const bytes = await readFile(filePath(kind as MediaKind, name!));
  return `data:${mimeOf(name!)};base64,${bytes.toString("base64")}`;
}
