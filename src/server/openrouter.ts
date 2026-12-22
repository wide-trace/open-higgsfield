import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { GenerationPlane, MediaRole, ModelEntry } from "@/generation/catalog/types";
import { PlatformError, type GenerationStatus, type QueuedGeneration } from "@/generation/platform";

import { API_BASE, DATA_DIR, MIME_EXT } from "./config";
import { inlineMedia, saveFile } from "./files";

async function call(apiKey: string, url: string, body?: unknown): Promise<Response> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
  });
  if (response.ok) return response;
  const text = await response.text();
  let message = text.slice(0, 400);
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } };
    message = parsed.error?.message ?? message;
  } catch {
    /* not JSON: the raw text is the reason */
  }
  throw new PlatformError(response.status, { detail: message || `OpenRouter failed (${response.status})` });
}

export async function checkKey(apiKey: string): Promise<void> {
  try {
    await call(apiKey, `${API_BASE}/key`);
  } catch (caught) {
    if (caught instanceof PlatformError && caught.status === 401) {
      throw new PlatformError(401, { detail: "OpenRouter rejected this key. Copy it again from openrouter.ai/keys" });
    }
    throw caught;
  }
}

export async function buildRequest(model: ModelEntry, plane: GenerationPlane) {
  const media = async (role: MediaRole) =>
    Promise.all((plane.media[role] ?? []).slice(0, model.roles[role] ?? 0).map((item) => inlineMedia(item.url)));
  const [start, end, references, videos, audios] = await Promise.all(
    (["start", "end", "reference", "video", "audio"] as const).map(media),
  );

  const attached = {
    image: start!.length + end!.length + references!.length,
    video: videos!.length,
    audio: audios!.length,
  };
  const missing = (model.requires ?? []).filter((kind) => attached[kind] === 0);
  if (missing.length) throw new Error(`${model.label} needs an attached ${missing.join(" and ")}`);

  const image = (url: string) => ({ type: "image_url", image_url: { url } });
  const inputs = [
    ...references!.map(image),
    ...videos!.map((url) => ({ type: "video_url", video_url: { url } })),
    ...audios!.map((url) => ({ type: "audio_url", audio_url: { url } })),
  ];
  const dial = (key: string) => {
    const value = plane.settings[key];
    return typeof value === "string" && value !== "auto" ? value : undefined;
  };
  const shared = {
    model: model.id,
    prompt: plane.prompt.text,
    aspect_ratio: dial("aspectRatio"),
    resolution: dial("resolution"),
    ...(inputs.length ? { input_references: inputs } : {}),
  };

  if (model.surface === "image") {
    return {
      ...shared,
      quality: dial("quality"),
      background: dial("background"),
      output_format: dial("outputFormat"),
    };
  }

  const frames = [
    ...start!.map((url) => ({ ...image(url), frame_type: "first_frame" })),
    ...end!.map((url) => ({ ...image(url), frame_type: "last_frame" })),
  ];
  const duration = dial("duration");
  return {
    ...shared,
    duration: duration ? Number(duration) : undefined,
    generate_audio:
      typeof plane.settings.generateAudio === "boolean" ? plane.settings.generateAudio : undefined,
    ...(frames.length ? { frame_images: frames } : {}),
  };
}

/* ---------- video: OpenRouter's own async jobs ---------- */

const VIDEO_ID = /^[A-Za-z0-9_-]{4,160}$/;

export async function submitVideo(apiKey: string, body: unknown): Promise<QueuedGeneration> {
  const data = (await (await call(apiKey, `${API_BASE}/videos`, body)).json()) as { id?: unknown };
  if (typeof data.id !== "string" || !VIDEO_ID.test(data.id)) {
    throw new PlatformError(502, { detail: "OpenRouter answered without a job id" });
  }
  return { requestId: data.id, status: "queued", statusUrl: "", cancelUrl: "" };
}

async function videoStatus(apiKey: string, id: string): Promise<GenerationStatus> {
  if (!VIDEO_ID.test(id)) throw new PlatformError(400, { detail: "Invalid request id" });
  try {
    const job = (await (await call(apiKey, `${API_BASE}/videos/${id}`)).json()) as {
      status: string;
      error?: unknown;
      unsigned_urls?: string[];
      usage?: { cost?: number };
    };
    if (job.status === "completed") {
      const videos = await Promise.all(
        Array.from({ length: job.unsigned_urls?.length || 1 }, async (_, index) => {
          /* Built from our own base: the key only ever goes to OpenRouter. */
          const file = await call(apiKey, `${API_BASE}/videos/${id}/content?index=${index}`);
          const name = `${id}-${index}.mp4`;
          return { url: await saveFile("outputs", name, new Uint8Array(await file.arrayBuffer())) };
        }),
      );
      return { requestId: id, status: "completed", video: videos[0], cost: job.usage?.cost };
    }
    if (job.status === "failed" || job.status === "expired") {
      return { requestId: id, status: "failed", error: errorText(job.error) ?? `job ${job.status}` };
    }
    if (job.status === "cancelled") return { requestId: id, status: "canceled" };
    return { requestId: id, status: "in_progress" };
  } catch (caught) {
    /* A paid job must not be written off over a dropped connection. */
    if (caught instanceof PlatformError && caught.status < 500 && caught.status !== 429) throw caught;
    return { requestId: id, status: "in_progress" };
  }
}

function errorText(error: unknown): string | undefined {
  if (typeof error === "string") return error || undefined;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : undefined;
}

/* ---------- images: one long request, run here as a background job ----------

   Server actions queue one behind another, so the submit cannot wait for the
   picture. The finished job is also written to disk: a restart keeps it. */

const IMAGE_ID = /^img-[0-9a-f-]{36}$/;
const jobs: Map<string, GenerationStatus> = ((globalThis as { studioJobs?: Map<string, GenerationStatus> })
  .studioJobs ??= new Map());

export function submitImage(apiKey: string, body: unknown): QueuedGeneration {
  const requestId = `img-${randomUUID()}`;
  jobs.set(requestId, { requestId, status: "in_progress" });
  void runImage(apiKey, requestId, body)
    .catch((caught): GenerationStatus => ({
      requestId,
      status: "failed",
      error: caught instanceof Error ? caught.message : String(caught),
    }))
    .then(async (result) => {
      jobs.set(requestId, result);
      await saveFile("outputs", `${requestId}.json`, JSON.stringify(result));
    })
    .catch((caught) => console.error("[image] could not record the job", caught));
  return { requestId, status: "queued", statusUrl: "", cancelUrl: "" };
}

async function runImage(apiKey: string, requestId: string, body: unknown): Promise<GenerationStatus> {
  const data = (await (await call(apiKey, `${API_BASE}/images`, body)).json()) as {
    data?: Array<{ b64_json?: string; media_type?: string }>;
    usage?: { cost?: number };
  };
  const images = await Promise.all(
    (data.data ?? [])
      .filter((item) => item.b64_json)
      .map(async (item, index) => {
        const ext = MIME_EXT[item.media_type ?? "image/png"] ?? "png";
        const bytes = Buffer.from(item.b64_json!, "base64");
        return { url: await saveFile("outputs", `${requestId}-${index}.${ext}`, bytes) };
      }),
  );
  if (!images.length) throw new Error("OpenRouter returned no image");
  return { requestId, status: "completed", images, cost: data.usage?.cost };
}

async function imageStatus(id: string): Promise<GenerationStatus> {
  if (!IMAGE_ID.test(id)) throw new PlatformError(400, { detail: "Invalid request id" });
  const held = jobs.get(id);
  if (held) return held;
  try {
    return JSON.parse(await readFile(path.join(DATA_DIR, "outputs", `${id}.json`), "utf8")) as GenerationStatus;
  } catch {
    return {
      requestId: id,
      status: "failed",
      error: "the studio restarted while this image was being made; check your OpenRouter activity",
    };
  }
}

export function requestStatus(apiKey: string, id: string): Promise<GenerationStatus> {
  return id.startsWith("img-") ? imageStatus(id) : videoStatus(apiKey, id);
}
