"use server";

import { cookies } from "next/headers";

import { loadCatalog } from "@/server/catalog";
import { buildRequest, checkKey, requestStatus, submitImage, submitVideo } from "@/server/openrouter";

import { getModel, parseSettings } from "./catalog";
import type { GenerationPlane } from "./catalog/types";
import {
  MissingCredentialsError,
  OPENROUTER_KEY_COOKIE,
  PLATFORM_KEY_COOKIE,
  PLATFORM_KEY_COOKIE_OPTIONS,
  decodeCredentials,
  encodeCredentials,
  parseCredentialInput,
  parseOpenRouterKey,
} from "./credentials";
import { createPlatformClient } from "./platform";
import type { QueuedGeneration, StatusResult } from "./platform";
import { getProvider } from "./provider";
import { toPlatform } from "./to-platform";

/* Failures come back as values: a production build hides the message of an
   error thrown by a server action, and "needs an attached image" has to reach
   the visitor. */
export async function savePlatformCredentials(data: unknown): Promise<{ error?: string }> {
  try {
    const openrouter = getProvider() === "openrouter";
    let value: string;
    if (openrouter) {
      value = parseOpenRouterKey(data);
      await checkKey(value);
    } else {
      value = encodeCredentials(parseCredentialInput(data).apiKey);
    }
    (await cookies()).set(keyCookie(), value, PLATFORM_KEY_COOKIE_OPTIONS);
    return {};
  } catch (caught) {
    return { error: caught instanceof Error ? caught.message : "Could not save the key" };
  }
}

export async function clearPlatformCredentials() {
  const jar = await cookies();
  jar.set(keyCookie(), "", { ...PLATFORM_KEY_COOKIE_OPTIONS, maxAge: 0 });
}

export async function hasPlatformCredentials() {
  if (getProvider() === "openrouter") return Boolean((await cookies()).get(OPENROUTER_KEY_COOKIE)?.value);
  return (await readStoredCredentials()) !== null;
}

export async function submitGeneration(
  plane: GenerationPlane,
): Promise<QueuedGeneration | { error: string }> {
  try {
    if (getProvider() === "openrouter") return await submitOpenRouter(plane);
    const model = getModel(plane.model);
    const parsed: GenerationPlane = {
      ...plane,
      settings: parseSettings(model, plane.settings),
    };
    const { path, body } = toPlatform(parsed);
    return await createPlatformClient(await readCredentials()).submit(path, body);
  } catch (caught) {
    return { error: caught instanceof Error ? caught.message : String(caught) };
  }
}

async function submitOpenRouter(plane: GenerationPlane): Promise<QueuedGeneration> {
  const apiKey = await readOpenRouterKey();
  const model = (await loadCatalog()).find((entry) => entry.id === plane.model);
  if (!model) throw new Error(`Unknown model: ${plane.model}`);
  const body = await buildRequest(model, { ...plane, settings: parseSettings(model, plane.settings) });
  return model.surface === "image" ? submitImage(apiKey, body) : submitVideo(apiKey, body);
}

/** Every request in flight, answered in one round trip. Next dispatches server
    actions one at a time per client, so a poll per run would queue ahead of the
    next submit — the fan-out belongs on this side of the call, where it is
    genuinely parallel. */
export async function getGenerationStatuses(data: unknown): Promise<StatusResult[]> {
  const requestIds = parseRequestIds(data);
  let status: (requestId: string) => ReturnType<typeof requestStatus>;
  if (getProvider() === "openrouter") {
    const apiKey = await readOpenRouterKey();
    status = (requestId) => requestStatus(apiKey, requestId);
  } else {
    const client = createPlatformClient(await readCredentials());
    status = (requestId) => client.status(requestId);
  }
  return Promise.all(
    requestIds.map(async (requestId): Promise<StatusResult> => {
      try {
        return { requestId, status: await status(requestId) };
      } catch (caught) {
        return { requestId, error: caught instanceof Error ? caught.message : String(caught) };
      }
    }),
  );
}

function keyCookie() {
  return getProvider() === "openrouter" ? OPENROUTER_KEY_COOKIE : PLATFORM_KEY_COOKIE;
}

async function readOpenRouterKey() {
  const apiKey = (await cookies()).get(OPENROUTER_KEY_COOKIE)?.value;
  if (!apiKey) throw new MissingCredentialsError();
  return apiKey;
}

async function readStoredCredentials() {
  const jar = await cookies();
  return decodeCredentials(jar.get(PLATFORM_KEY_COOKIE)?.value);
}

async function readCredentials() {
  const stored = await readStoredCredentials();
  if (!stored) throw new MissingCredentialsError();
  const baseUrl = process.env.HF_API_BASE_URL;
  if (!baseUrl) throw new Error("Missing HF_API_BASE_URL");
  return { ...stored, baseUrl };
}

function parseRequestIds(data: unknown): string[] {
  const payload = asObject(data, "Invalid status payload");
  const requestIds = payload.requestIds;
  if (!Array.isArray(requestIds) || requestIds.length === 0) {
    throw new Error("Invalid request ids");
  }
  return requestIds.map((requestId) => {
    if (typeof requestId !== "string" || !requestId) throw new Error("Invalid request id");
    return requestId;
  });
}

function asObject(data: unknown, message: string): Record<string, unknown> {
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error(message);
  return data as Record<string, unknown>;
}
