import { createHash, timingSafeEqual } from "node:crypto";
import { GenerationDisabledError, HiggsfieldRequestError, ServiceConfigurationError } from "../generation/service-errors";
import { BodyTooLarge, readBytes } from "../mcp/media";
import { executeTool } from "../mcp/tools";

type SaveMedia = Parameters<typeof executeTool>[2];
const prefix = "/api/v1";
const tokenPattern = /^[A-Za-z0-9_-]{43,128}$/;
const responseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const routes: ReadonlyArray<{ path: RegExp; method: string }> = [
  { path: /^\/models$/, method: "GET" },
  { path: /^\/models\/([^/]+)$/, method: "GET" },
  { path: /^\/generations$/, method: "POST" },
  { path: /^\/generations\/([^/]+)$/, method: "GET" },
  { path: /^\/uploads$/, method: "POST" },
];

class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...responseHeaders, ...extraHeaders } });
}

function errorResponse(status: number, code: string, message: string, headers?: Record<string, string>) {
  return json({ error: { code, message } }, status, headers);
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

async function readJson(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new HttpError(415, "unsupported_media_type", "Use Content-Type: application/json");
  }
  try {
    const bytes = await readBytes(request, maxBytes);
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object");
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof BodyTooLarge) throw new HttpError(413, "body_too_large", "Request body exceeds the limit");
    throw new HttpError(400, "invalid_json", "Expected a valid UTF-8 JSON object");
  }
}

export function createRestHandler(
  save: SaveMedia,
  env: NodeJS.ProcessEnv = process.env,
  fetchRemote: typeof fetch = fetch,
) {
  return async (request: Request): Promise<Response> => {
    const expected = env.OPEN_HIGGSFIELD_REST_TOKEN ?? "";
    if (!tokenPattern.test(expected)) {
      return errorResponse(503, "rest_unavailable", "REST API credentials are not configured");
    }

    const supplied = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/i)?.[1] ?? "";
    if (!timingSafeEqual(digest(supplied), digest(expected))) {
      return errorResponse(401, "unauthorized", "Valid bearer token required", {
        "WWW-Authenticate": 'Bearer realm="OpenHiggsfield REST"',
      });
    }

    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix + "/")) return errorResponse(404, "not_found", "Route not found");
    const path = url.pathname.slice(prefix.length);
    const route = routes.find((entry) => entry.path.test(path));
    if (!route) return errorResponse(404, "not_found", "Route not found");
    if (request.method !== route.method) {
      return errorResponse(405, "method_not_allowed", "Method not allowed", { Allow: route.method });
    }

    const run = (name: string, args: unknown) => executeTool(name, args, save, env, fetchRemote);
    try {
      if (path === "/models") {
        const surface = url.searchParams.get("surface");
        if (surface !== null && surface !== "image" && surface !== "video") {
          throw new HttpError(400, "invalid_surface", "surface must be image or video");
        }
        return json(await run("list_models", surface ? { surface } : {}));
      }
      if (path === "/generations") {
        const { type, ...args } = await readJson(request, 64_000);
        if (type !== "image" && type !== "video") throw new HttpError(400, "invalid_type", "type must be image or video");
        const job = await run(type === "image" ? "generate_image" : "generate_video", args);
        return json(job, 202);
      }
      if (path === "/uploads") {
        return json(await run("upload_base64", await readJson(request, 4_100_000)), 201);
      }
      const id = decodeURIComponent(path.slice(path.lastIndexOf("/") + 1));
      if (path.startsWith("/models/")) {
        if (!/^[A-Za-z0-9_.-]{1,100}$/.test(id)) throw new HttpError(400, "invalid_id", "Invalid model ID");
        const result = await run("list_models", { model: id });
        return json(result);
      }
      return json(await run("get_generation_status", { requestId: id }));
    } catch (error) {
      if (error instanceof HttpError) return errorResponse(error.status, error.code, error.message);
      if (error instanceof GenerationDisabledError) return errorResponse(503, "generation_disabled", error.message);
      if (error instanceof ServiceConfigurationError) return errorResponse(503, "service_unavailable", error.message);
      if (error instanceof HiggsfieldRequestError) {
        if (error.upstreamStatus === 404 && path.startsWith("/generations/")) {
          return errorResponse(404, "generation_not_found", "Generation not found");
        }
        if (error.upstreamStatus === 429) return errorResponse(429, "upstream_rate_limit", error.message);
        if (error.upstreamStatus === 400 || error.upstreamStatus === 422) {
          return errorResponse(422, "upstream_rejected_input", error.message);
        }
        return errorResponse(502, "upstream_error", error.message);
      }
      if (error instanceof URIError) return errorResponse(400, "invalid_id", "Invalid resource ID");
      if (error instanceof Error && error.message.startsWith("Unknown model:")) {
        return errorResponse(404, "model_not_found", "Model not found");
      }
      if (error instanceof Error && error.constructor === Error) return errorResponse(400, "invalid_input", error.message);
      return errorResponse(500, "internal_error", "Unable to complete the request");
    }
  };
}
