import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createRestHandler } from "../src/rest/handler.ts";

const root = "https://your-openhiggsfield.example/api/v1";
const env = {
  OPEN_HIGGSFIELD_REST_TOKEN: randomBytes(32).toString("base64url"),
  HF_API_KEY: "fake:test-only",
  HF_API_BASE_URL: "https://provider.example",
  MCP_ENABLE_GENERATION: "true",
  MCP_MEDIA_HOSTS: "media.example",
};
const png = Buffer.from("89504e470d0a1a0a0000000049454e44ae426082", "hex");

function fixture(overrides = {}) {
  const calls = [];
  const files = [];
  const handle = createRestHandler(
    async (filename, bytes, mime) => {
      files.push({ filename, bytes, mime });
      return { url: "https://media.example/" + filename };
    },
    { ...env, ...overrides },
    async (input, init) => {
      const path = new URL(input).pathname;
      calls.push({ path, init });
      if (path.endsWith("/missing/status")) return Response.json({ detail: "private upstream details" }, { status: 404 });
      if (path.endsWith("/limited/status")) return Response.json({ detail: "private upstream details" }, { status: 429 });
      if (path.endsWith("/offline/status")) throw new Error("private network details");
      if (path === "/requests/test-job/status") {
        return Response.json({ request_id: "test-job", status: "completed", images: [{ url: "https://media.example/image.png" }] });
      }
      if (["/higgsfield-ai/soul/v2/standard", "/kling-video/v3.0-turbo/text-to-video"].includes(path)) {
        return Response.json({ request_id: "test-job", status: "queued" });
      }
      return Response.json({}, { status: 500 });
    },
  );
  return { handle, calls, files };
}

function req(path, { method = "GET", token = env.OPEN_HIGGSFIELD_REST_TOKEN, body, headers } = {}) {
  return new Request(root + path, {
    method,
    headers: {
      ...(token && { Authorization: "Bearer " + token }),
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

test("REST API requires its own configured token and no authentication headers leak", async () => {
  const { handle, calls } = fixture();
  for (const token of ["", "a".repeat(43), "fake:test-only"]) {
    const response = await handle(req("/models", { token }));
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate"), /^Bearer /);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.ok(!(await response.text()).includes(env.OPEN_HIGGSFIELD_REST_TOKEN));
  }
  const unavailable = fixture({ OPEN_HIGGSFIELD_REST_TOKEN: "" });
  assert.equal((await unavailable.handle(req("/models"))).status, 503);
  assert.equal(calls.length, 0);
});

test("REST lists the original catalog, filters by type, and returns model details", async () => {
  const { handle, calls } = fixture();
  const response = await handle(req("/models"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).models.length, 38);
  const videos = await (await handle(req("/models?surface=video"))).json();
  assert.equal(videos.models.length, 30);
  assert.ok(videos.models.every((model) => model.surface === "video"));
  const model = await (await handle(req("/models/soul-2"))).json();
  assert.ok(model.models[0].settings.batchSize);
  assert.equal((await handle(req("/models/absent"))).status, 404);
  assert.equal((await handle(req("/models?surface=audio"))).status, 400);
  assert.equal(calls.length, 0);
});

test("REST submits image and video jobs with the existing mapping and queries their status", async () => {
  const { handle, calls } = fixture();
  for (const [type, model] of [["image", "soul-2"], ["video", "kling-3-turbo"]]) {
    const submitted = await handle(req("/generations", { method: "POST", body: { type, model, prompt: "Test", confirm: true } }));
    assert.equal(submitted.status, 202);
    assert.deepEqual(await submitted.json(), { requestId: "test-job", status: "queued" });
  }
  assert.equal(calls[0].init.headers.Authorization, "Key fake:test-only");
  assert.equal(JSON.parse(calls[1].init.body).prompt, "Test");
  const result = await (await handle(req("/generations/test-job"))).json();
  assert.equal(result.images[0].url, "https://media.example/image.png");
});

test("REST validates requests and requires approval before sending generation", async () => {
  const { handle, calls } = fixture();
  const generation = { type: "image", model: "soul-2", prompt: "Test" };
  assert.equal((await handle(req("/generations", { method: "POST", body: generation }))).status, 400);
  const disabled = fixture({ MCP_ENABLE_GENERATION: "false" });
  const response = await disabled.handle(req("/generations", { method: "POST", body: { ...generation, confirm: true } }));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "generation_disabled");
  assert.equal(disabled.calls.length, 0);
  assert.equal((await handle(req("/generations", { method: "POST", body: "[" }))).status, 400);
  assert.equal((await handle(req("/generations", { method: "POST", body: {}, headers: { "Content-Type": "text/plain" } }))).status, 415);
  assert.equal((await handle(req("/generations", { method: "POST", body: { prompt: "x".repeat(64_000) } }))).status, 413);
  const wrongMethod = await handle(req("/generations"));
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("allow"), "POST");
  assert.equal((await handle(req("/generations/foo%2Fbar"))).status, 400);
  assert.equal((await handle(req("/unknown"))).status, 404);
  assert.equal(calls.length, 0);
});

test("REST reports provider errors without exposing provider responses", async () => {
  const { handle } = fixture();
  for (const [id, status] of [["missing", 404], ["limited", 429], ["offline", 502]]) {
    const response = await handle(req("/generations/" + id));
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private/);
  }
});

test("REST stores validated uploads through the shared adapter", async () => {
  const { handle, files } = fixture();
  const body = { base64: png.toString("base64"), contentType: "image/png" };
  const uploaded = await handle(req("/uploads", { method: "POST", body }));
  assert.equal(uploaded.status, 201);
  assert.deepEqual(await uploaded.json(), { url: "https://media.example/media.png" });
  assert.deepEqual(files[0].bytes, png);
  assert.equal((await handle(req("/uploads", { method: "POST", body: { ...body, contentType: "image/jpeg" } }))).status, 400);
  assert.equal(files.length, 1);
});
