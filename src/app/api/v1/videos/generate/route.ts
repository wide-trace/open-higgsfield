import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { authorizeApiRequest, unauthorized } from "@/generation/api-auth";
import { ensureApiJobsTable, insertApiJob } from "@/generation/api-db";
import { MODELS, getModel, parseSettings, type GenerationPlane, type MediaItem, type MediaRole } from "@/generation/catalog";
import { createPlatformClient } from "@/generation/platform";
import { toPlatform } from "@/generation/to-platform";

export const runtime = "nodejs";
const BASE_URL = process.env.HF_API_BASE_URL || "https://api.higgsfield.ai";
const ROLES: MediaRole[] = ["start", "end", "reference", "video", "audio"];

function client() {
  const apiKey = process.env.HF_API_KEY;
  if (!apiKey) throw new Error("HF_API_KEY is not configured.");
  return createPlatformClient({ apiKey, baseUrl: BASE_URL });
}
function parseMedia(value: unknown, model: ReturnType<typeof getModel>): GenerationPlane["media"] {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("media must be an object.");
  const result: GenerationPlane["media"] = {};
  for (const role of ROLES) {
    const entries = (value as Record<string, unknown>)[role];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) throw new Error(`media.${role} must be an array.`);
    const maximum = model.roles[role] ?? 0;
    if (entries.length > maximum) throw new Error(`Model ${model.id} accepts at most ${maximum} ${role} media item(s).`);
    result[role] = entries.map((entry, index) => {
      const url = entry && typeof entry === "object" ? (entry as { url?: unknown }).url : undefined;
      if (typeof url !== "string" || !/^https?:\/\//i.test(url)) throw new Error(`media.${role}[${index}].url must be an HTTP(S) URL.`);
      return { id: randomUUID(), url, role } satisfies MediaItem;
    });
  }
  return result;
}

export async function POST(request: Request) {
  if (!authorizeApiRequest(request)) return unauthorized();
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.model !== "string" || typeof body.prompt !== "string" || !body.prompt.trim()) {
      return NextResponse.json({ error: { code: "invalid_request", message: "model and non-empty prompt are required." } }, { status: 400 });
    }
    const model = getModel(body.model);
    if (model.surface !== "video") return NextResponse.json({ error: { code: "invalid_model_type", message: "The selected model is not a video model." } }, { status: 400 });
    const rawSettings = body.settings ?? {};
    if (!rawSettings || typeof rawSettings !== "object" || Array.isArray(rawSettings)) {
      return NextResponse.json({ error: { code: "invalid_settings", message: "settings must be an object." } }, { status: 400 });
    }
    const plane: GenerationPlane = {
      model: model.id,
      prompt: { text: body.prompt.trim() },
      media: parseMedia(body.media, model),
      settings: parseSettings(model, rawSettings as Record<string, unknown>),
    };
    const mapped = toPlatform(plane);
    await ensureApiJobsTable();
    const submitted = await client().submit(mapped.path, mapped.body);
    const id = randomUUID();
    await insertApiJob({
      id, providerRequestId: submitted.requestId, model: model.id,
      status: submitted.status, prompt: plane.prompt.text,
      input: { model: model.id, prompt: plane.prompt.text, media: plane.media, settings: plane.settings },
    });
    return NextResponse.json({
      id, request_id: submitted.requestId, model: model.id, status: submitted.status,
      status_url: `/api/v1/videos/${id}`, cancel_url: `/api/v1/videos/${id}/cancel`,
    }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Generation request failed.";
    const status = typeof error === "object" && error && "status" in error ? Number((error as { status: unknown }).status) : 400;
    return NextResponse.json({ error: { code: "generation_failed", message } }, { status: status >= 400 && status < 600 ? status : 502 });
  }
}

export async function GET(request: Request) {
  if (!authorizeApiRequest(request)) return unauthorized();
  return NextResponse.json({
    models: MODELS.filter((model) => model.surface === "video").map((model) => ({
      id: model.id, name: model.label, settings: model.settings, media_roles: model.roles,
    })),
  });
}
