import {
  fromImageModel,
  fromVideoModel,
  type ImageModelInfo,
  type VideoModelInfo,
} from "@/generation/catalog/from-openrouter";
import type { ModelEntry } from "@/generation/catalog/types";

import { API_BASE } from "./config";

const TTL_MS = 60 * 60_000;
/* The studio opens on the first entry of a surface: inexpensive, familiar ones. */
const DEFAULTS = ["bytedance/seedance-2.0-mini", "google/gemini-3.1-flash-image"];
let cached: { at: number; models: ModelEntry[] } | null = null;

async function list<T>(path: string): Promise<T[]> {
  const response = await fetch(`${API_BASE}${path}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`OpenRouter model list failed (${response.status})`);
  return ((await response.json()) as { data: T[] }).data;
}

/** Both lists are public: the catalog shows before any key is added. */
export async function loadCatalog(): Promise<ModelEntry[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.models;
  try {
    const [images, videos] = await Promise.all([
      list<ImageModelInfo>("/images/models"),
      list<VideoModelInfo>("/videos/models"),
    ]);
    const models = [...videos.map(fromVideoModel), ...images.map(fromImageModel)].sort(
      (a, b) => Number(DEFAULTS.includes(b.id)) - Number(DEFAULTS.includes(a.id)),
    );
    cached = { at: Date.now(), models };
    return models;
  } catch (error) {
    if (cached) return cached.models;
    throw error;
  }
}
