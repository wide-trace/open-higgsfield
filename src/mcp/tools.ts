import { MODELS, getModel, parseSettings } from "../generation/catalog/index";
import type { GenerationPlane, MediaRole, Surface } from "../generation/catalog/types";
import { isPlatformKey } from "../generation/credentials";
import { createPlatformClient, PlatformError } from "../generation/platform";
import { GenerationDisabledError, HiggsfieldRequestError, ServiceConfigurationError } from "../generation/service-errors";
import { toPlatform } from "../generation/to-platform";
import { MCP_SCOPE } from "./auth";
import { allowedUrl, BodyTooLarge, decodeBase64, DOWNLOAD_BYTES, identifyFile, readBytes, uploadTypes } from "./media";

type JsonObject = Record<string, unknown>;
type SaveMedia = (filename: string, data: Buffer, contentType: string) => Promise<{ url: string }>;
const roles: MediaRole[] = ["start", "end", "reference", "video", "audio"];
const text = { type: "string" };
const object = (properties: JsonObject, required: string[] = []) => ({
  type: "object", properties, required, additionalProperties: false,
});
const secure = [{ type: "oauth2", scopes: [MCP_SCOPE] }];
const generationSchema = object({
  model: text,
  prompt: { ...text, maxLength: 12000 },
  settings: { type: "object", additionalProperties: true },
  media: object(Object.fromEntries(roles.map((role) => [role, {
    type: "array", items: { type: "string", format: "uri" }, maxItems: 16,
  }]))),
  confirm: { type: "boolean", enum: [true], description: "True only after the user authorizes consuming generation credits." },
}, ["model", "prompt", "confirm"]);

function defineTool(name: string, description: string, inputSchema: JsonObject, readOnly: boolean, file = false) {
  return {
    name, description, inputSchema,
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: true },
    securitySchemes: secure,
    _meta: { securitySchemes: secure, ...(file ? { "openai/fileParams": ["file"] } : {}) },
  };
}

export const tools = [
  defineTool("list_models", "List image or video models from the studio catalog. Use model to inspect its settings and supported inputs.", object({
    surface: { type: "string", enum: ["image", "video"] }, model: text,
  }), true),
  defineTool("generate_image", "Queue image generation. Costs Higgsfield credits. Get the result with get_generation_status.", generationSchema, false),
  defineTool("generate_video", "Queue video generation. Costs Higgsfield credits. Get the result with get_generation_status.", generationSchema, false),
  defineTool("get_generation_status", "Get the status and output URLs for a Higgsfield request.", object({ requestId: text }, ["requestId"]), true),
  defineTool("upload_file", "Copy a user-selected ChatGPT attachment into public media storage. Ask the user before placing private material at a public URL.", object({
    file: object({ download_url: { ...text, format: "uri" }, file_id: text, mime_type: text, file_name: text }, ["download_url", "file_id"]),
  }, ["file"]), false, true),
  defineTool("upload_base64", "Store an image, MP4, or WAV file encoded in standard base64. Returns a public media URL. Maximum 3 MB.", object({
    base64: { ...text, maxLength: 4_000_000 },
    contentType: { type: "string", enum: uploadTypes },
  }, ["base64", "contentType"]), false),
];

function shape(value: unknown, allowed: string[]): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some((key) => !allowed.includes(key))) throw new Error("Invalid arguments");
  return value as JsonObject;
}

function string(value: unknown, field: string, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("Invalid " + field);
  return value;
}

function platform(env: NodeJS.ProcessEnv, fetchRemote: typeof fetch) {
  let baseUrl: URL;
  try {
    baseUrl = new URL(env.HF_API_BASE_URL ?? "");
  } catch {
    throw new ServiceConfigurationError("Higgsfield credentials are not configured");
  }
  const apiKey = env.HF_API_KEY;
  if (baseUrl.protocol !== "https:" || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash
    || !isPlatformKey(apiKey)) {
    throw new ServiceConfigurationError("Higgsfield credentials are not configured");
  }
  return createPlatformClient({
    apiKey, baseUrl: baseUrl.href, log: false,
    fetch: async (input, options) => {
      try {
        return await fetchRemote(input, {
          ...options, signal: AbortSignal.timeout(15_000), redirect: "error", cache: "no-store",
        });
      } catch {
        throw new HiggsfieldRequestError(null);
      }
    },
  });
}

function generationPlane(surface: Surface, value: unknown, env: NodeJS.ProcessEnv): GenerationPlane {
  const args = shape(value, ["model", "prompt", "settings", "media", "confirm"]);
  if (args.confirm !== true) throw new Error("The user must authorize generation credits");
  if (env.MCP_ENABLE_GENERATION !== "true") throw new GenerationDisabledError("Higgsfield generation is disabled in this deployment");
  const model = getModel(string(args.model, "model", 100));
  if (model.surface !== surface) throw new Error("Model does not generate this media type");
  const prompt = string(args.prompt, "prompt", 12000);
  const settings = shape(args.settings ?? {}, Object.keys(model.settings));
  for (const [name, value] of Object.entries(settings)) {
    const field = model.settings[name];
    const expected = { enum: "string", range: "number", boolean: "boolean" }[field.type];
    if (typeof value !== expected || (typeof value === "number" && !Number.isFinite(value))) {
      throw new Error("Invalid setting " + name);
    }
  }
  const media: GenerationPlane["media"] = {};
  const input = shape(args.media ?? {}, roles);
  for (const role of roles) {
    if (!Object.hasOwn(input, role)) continue;
    const urls = input[role];
    if (!Array.isArray(urls) || urls.length > (model.roles[role] ?? 0)) throw new Error("Invalid media role " + role);
    media[role] = urls.map((url, index) => ({
      id: String(index),
      url: allowedUrl(string(url, "media URL", 4096), env.MCP_MEDIA_HOSTS).href,
      role,
    }));
  }
  return { model: model.id, prompt: { text: prompt }, settings: parseSettings(model, settings), media };
}

export async function executeTool(name: string, args: unknown, save: SaveMedia, env: NodeJS.ProcessEnv, fetchRemote: typeof fetch) {
  try {
    switch (name) {
      case "list_models": {
        const { surface, model } = shape(args, ["surface", "model"]);
        if (surface !== undefined && surface !== "image" && surface !== "video") throw new Error("Invalid surface");
        const selected = model === undefined ? MODELS : [getModel(string(model, "model", 100))];
        return { models: selected.filter((entry) => !surface || entry.surface === surface)
          .map(({ id, label, surface, roles, settings }) => ({
            id, label, surface, ...(model === undefined ? {} : { roles, settings }),
          })) };
      }
      case "generate_image":
      case "generate_video": {
        const { path, body } = toPlatform(generationPlane(name === "generate_image" ? "image" : "video", args, env));
        const { requestId, status } = await platform(env, fetchRemote).submit(path, body);
        return { requestId, status };
      }
      case "get_generation_status": {
        const { requestId } = shape(args, ["requestId"]);
        const id = string(requestId, "requestId", 160);
        if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid requestId");
        const { status, images, video, error } = await platform(env, fetchRemote).status(id);
        return { requestId: id, status, images, video, ...(error == null ? {} : { error: "Higgsfield reported a generation error" }) };
      }
      case "upload_base64": {
        const input = shape(args, ["base64", "contentType"]);
        const data = decodeBase64(string(input.base64, "base64", 4_000_000));
        const { contentType, extension } = identifyFile(data, string(input.contentType, "contentType", 100));
        return save("media." + extension, data, contentType);
      }
      case "upload_file": {
        const input = shape(shape(args, ["file"]).file, ["download_url", "file_id", "mime_type", "file_name"]);
        string(input.file_id, "file_id", 256);
        const url = allowedUrl(string(input.download_url, "download_url", 4096), env.MCP_FILE_DOWNLOAD_HOSTS);
        let response: Response;
        try {
          response = await fetchRemote(url, { signal: AbortSignal.timeout(15_000), redirect: "error", cache: "no-store" });
        } catch {
          throw new Error("Unable to retrieve the attachment");
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error("Unable to retrieve the attachment");
        }
        const data = await readBytes(response, DOWNLOAD_BYTES);
        const declared = input.mime_type === undefined ? response.headers.get("content-type") ?? undefined
          : string(input.mime_type, "mime_type", 100);
        const { contentType, extension } = identifyFile(data, declared);
        return save("media." + extension, data, contentType);
      }
      default:
        throw new Error("Unknown tool");
    }
  } catch (error) {
    if (error instanceof PlatformError) throw new HiggsfieldRequestError(error.status);
    if (error instanceof BodyTooLarge) throw new Error("Attachment exceeds 20 MB");
    throw error;
  }
}
