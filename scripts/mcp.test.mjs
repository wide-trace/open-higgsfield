import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { resourceMetadata, readAuthConfig } from "../src/mcp/auth.ts";
import { createMcpHandler } from "../src/mcp/transport.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const env = {
  MCP_PUBLIC_URL: "https://studio.example/mcp",
  MCP_OAUTH_ISSUER: "https://id.example/",
  MCP_OAUTH_JWKS_URL: "https://id.example/jwks",
  MCP_OWNER_SUB: "owner",
  HF_API_BASE_URL: "https://generator.example",
  HF_API_KEY: "fake:test-only",
  MCP_MEDIA_HOSTS: "storage.example",
  MCP_FILE_DOWNLOAD_HOSTS: "files.example",
  MCP_ENABLE_GENERATION: "true",
};
const externalCalls = [];
const stored = [];
const png = Buffer.from("89504e470d0a1a0a0000000049454e44ae426082", "hex");
const mockFetch = async (input, options) => {
  const url = String(input);
  externalCalls.push({ url, options });
  if (url === env.MCP_OAUTH_JWKS_URL) {
    return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256", use: "sig" }] });
  }
  if (url === "https://files.example/media") return new Response(png, { headers: { "Content-Type": "image/png" } });
  if (url === "https://files.example/oversize") return new Response(png, { headers: { "Content-Length": "20000001" } });
  assert.equal(options.headers.Authorization, "Key fake:test-only");
  assert.equal(options.redirect, "error");
  if (url.endsWith("/requests/test-job/status")) {
    return Response.json({ request_id: "test-job", status: "completed", video: { url: "https://storage.example/output.mp4" } });
  }
  if (["/higgsfield-ai/soul/v2/standard", "/kling-video/v3.0-turbo/image-to-video"].some((path) => url.endsWith(path))) {
    assert.equal(options.method, "POST");
    return Response.json({ request_id: "test-job" });
  }
  assert.fail("Unexpected outbound URL " + url);
};
const save = async (filename, data, contentType) => {
  stored.push({ filename, data, contentType });
  return { url: "https://storage.example/upload/" + filename };
};
const handler = createMcpHandler(save, env, mockFetch);
function token(overrides = {}) {
  const payload = {
    sub: "owner", iss: env.MCP_OAUTH_ISSUER, aud: env.MCP_PUBLIC_URL,
    exp: Math.floor(Date.now() / 1000) + 300, scope: "higgsfield:use", ...overrides,
  };
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const data = encode({ alg: "RS256", kid: "test" }) + "." + encode(payload);
  return "Bearer " + data + "." + sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url");
}
function request(method, params, options = {}) {
  const body = { jsonrpc: "2.0", id: 1, method, params };
  if (options.notification) delete body.id;
  return new Request(env.MCP_PUBLIC_URL, {
    method: options.http ?? "POST",
    headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      ...(!options.noAuth && { Authorization: options.token ?? token() }), ...options.headers,
    },
    ...(!options.http && { body: JSON.stringify(body) }),
  });
}
async function call(name, args, target = handler) {
  const response = await target(request("tools/call", { name, arguments: args }));
  assert.equal(response.status, 200);
  return (await response.json()).result;
}

test("OAuth metadata advertises the audience and scopes", () => {
  const config = readAuthConfig(env);
  assert.equal(resourceMetadata(config).resource, env.MCP_PUBLIC_URL);
  assert.deepEqual(resourceMetadata(config).scopes_supported, ["higgsfield:use"]);
});

test("auth rejects missing, expired, mismatched, forged and unauthorized tokens", async () => {
  const absent = await handler(request("tools/list", {}, { noAuth: true }));
  assert.equal(absent.status, 401);
  assert.match(absent.headers.get("www-authenticate"), /\.well-known\/oauth-protected-resource\/mcp/);
  for (const overrides of [{ aud: "https://other.example/" }, { exp: 1 }, { iss: "https://other.example/" }, { nbf: 9e9 }]) {
    assert.equal((await handler(request("tools/list", {}, { token: token(overrides) }))).status, 401);
  }
  const [header, payload, signed] = token().split(".");
  const forged = [header, payload, (signed.startsWith("a") ? "b" : "a") + signed.slice(1)].join(".");
  assert.equal((await handler(request("tools/list", {}, { token: forged }))).status, 401);
  for (const overrides of [{ sub: "visitor" }, { scope: "openid" }]) {
    assert.equal((await handler(request("tools/list", {}, { token: token(overrides) }))).status, 403);
  }
  assert.equal((await handler(request("tools/list", {}, { headers: { Origin: "https://other.example" } }))).status, 403);
});

test("public discovery advertises tools while tool calls still require OAuth", async () => {
  const discoverable = createMcpHandler(save, { ...env, MCP_PUBLIC_DISCOVERY: "true" }, mockFetch);
  const noAuth = { noAuth: true };
  const stream = await discoverable(request("tools/list", {}, { ...noAuth, http: "GET" }));
  assert.equal(stream.status, 405);
  assert.equal(stream.headers.get("allow"), "POST");
  assert.equal(stream.headers.has("www-authenticate"), false);
  const initialize = await discoverable(request("initialize", {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" },
  }, noAuth));
  assert.equal(initialize.status, 200);
  const list = await discoverable(request("tools/list", {}, noAuth));
  assert.equal(list.status, 200);
  const partialToken = { token: token({ scope: "openid" }) };
  const partialDiscovery = await discoverable(request("tools/list", {}, partialToken));
  assert.equal(partialDiscovery.status, 200);
  assert.equal((await partialDiscovery.json()).result.tools.length, 6);
  const partialCall = await discoverable(request("tools/call", { name: "list_models" }, partialToken));
  assert.equal(partialCall.status, 403);
  assert.match(partialCall.headers.get("www-authenticate"), /insufficient_scope/);
  const models = (await list.json()).result.tools.find((tool) => tool.name === "list_models");
  assert.deepEqual(models._meta.securitySchemes, [{ type: "oauth2", scopes: ["higgsfield:use"] }]);
  for (const name of ["list_models", "generate_image"]) {
    const call = await discoverable(request("tools/call", { name, arguments: {} }, noAuth));
    const { result } = await call.json();
    assert.equal(result.isError, true);
    assert.match(result._meta["mcp/www_authenticate"][0], /resource_metadata=.*error_description=/);
    assert.equal(result.structuredContent, undefined);
  }
  const invalid = await discoverable(request("tools/call", { name: "list_models" }, { token: "Bearer invalid.token" }));
  assert.equal(invalid.status, 401);
  const allowed = await discoverable(request("tools/call", { name: "list_models", arguments: {} }));
  assert.equal((await allowed.json()).result.structuredContent.models.length, 38);
});

test("Streamable HTTP handles initialization, notifications, tools and unsupported requests", async () => {
  const initialize = await handler(request("initialize", {
    protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" },
  }));
  assert.equal((await initialize.json()).result.protocolVersion, "2025-03-26");
  assert.equal(initialize.headers.has("mcp-session-id"), false);
  const initialized = await handler(request("notifications/initialized", {}, { notification: true }));
  assert.equal(initialized.status, 202);
  assert.equal(await initialized.text(), "");
  const list = await handler(request("tools/list", {}));
  assert.equal((await list.json()).result.tools.length, 6);
  assert.match(list.headers.get("content-type"), /^application\/json/);
  assert.equal((await handler(request("tools/list", {}, { http: "GET" }))).status, 405);
  assert.equal((await handler(request("tools/list", {}, { headers: { "MCP-Protocol-Version": "wrong" } }))).status, 400);
  assert.equal((await handler(request("tools/list", {}, { headers: { Accept: "text/plain" } }))).status, 406);
});

test("catalog reflects image and video models and model-specific settings", async () => {
  const catalog = await call("list_models", { surface: "image" });
  assert.equal(catalog.structuredContent.models.length, 8);
  assert.ok(catalog.structuredContent.models.every((model) => model.surface === "image"));
  const details = await call("list_models", { model: "soul-2" });
  assert.ok(details.structuredContent.models[0].settings.batchSize);
});

test("modern clients discover capabilities and must mirror request metadata in HTTP headers", async () => {
  const version = "2026-07-28";
  const meta = { _meta: { "io.modelcontextprotocol/protocolVersion": version } };
  const headers = { "MCP-Protocol-Version": version, "Mcp-Method": "server/discover" };
  const response = await handler(request("server/discover", meta, { headers }));
  const discovery = (await response.json()).result;
  assert.equal(discovery.resultType, "complete");
  assert.ok(discovery.supportedVersions.includes(version));
  assert.equal(discovery._meta["io.modelcontextprotocol/serverInfo"].name, "open-higgsfield");
  const mismatch = await handler(request("tools/list", meta, { headers }));
  assert.equal(mismatch.status, 400);
  const toolHeaders = { ...headers, "Mcp-Method": "tools/call", "Mcp-Name": "list_models" };
  const tool = await handler(request("tools/call", { ...meta, name: "list_models", arguments: {} }, { headers: toolHeaders }));
  assert.equal((await tool.json()).result.structuredContent.models.length, 38);
});

test("generation validates confirmation, enable flag, model kind, settings and media before submission", async () => {
  const invalid = [
    { model: "soul-2", prompt: "test" },
    { model: "kling-3-turbo", prompt: "test", confirm: true },
    { model: "soul-2", prompt: "test", confirm: true, settings: { batchSize: 2 } },
    { model: "soul-2", prompt: "test", confirm: true, media: { video: ["https://storage.example/input.mp4"] } },
  ];
  const before = externalCalls.length;
  for (const args of invalid) assert.equal((await call("generate_image", args)).isError, true);
  const disabled = createMcpHandler(save, { ...env, MCP_ENABLE_GENERATION: "false" }, mockFetch);
  assert.equal((await call("generate_image", { model: "soul-2", prompt: "test", confirm: true }, disabled)).isError, true);
  assert.equal(externalCalls.length, before);
});

test("image and video submissions reuse the platform mapping and status parser", async () => {
  const image = await call("generate_image", { model: "soul-2", prompt: "test image", confirm: true });
  assert.equal(image.structuredContent.requestId, "test-job");
  const imageCall = externalCalls.at(-1);
  assert.equal(JSON.parse(imageCall.options.body).prompt, "test image");
  const video = await call("generate_video", {
    model: "kling-3-turbo", prompt: "test video", confirm: true, media: { start: ["https://storage.example/frame.png"] },
  });
  assert.equal(video.structuredContent.status, "queued");
  assert.equal(JSON.parse(externalCalls.at(-1).options.body).image_url, "https://storage.example/frame.png");
  const status = await call("get_generation_status", { requestId: video.structuredContent.requestId });
  assert.equal(status.structuredContent.video.url, "https://storage.example/output.mp4");
  assert.equal((await call("get_generation_status", { requestId: "../bad" })).isError, true);
});

test("uploads accept normalized bytes and reject unsupported MIME, hosts and oversize attachments", async () => {
  assert.match((await call("upload_base64", { base64: png.toString("base64"), contentType: "image/png" }))
    .structuredContent.url, /media\.png$/);
  assert.equal((await call("upload_base64", { base64: png.toString("base64"), contentType: "image/jpeg" })).isError, true);
  assert.equal((await call("upload_file", { file: { download_url: "https://127.0.0.1/file", file_id: "file_1" } })).isError, true);
  assert.equal((await call("upload_file", { file: { download_url: "https://files.example/oversize", file_id: "file_1" } })).isError, true);
  const file = await call("upload_file", { file: { download_url: "https://files.example/media", file_id: "file_1" } });
  assert.equal(file.isError, undefined);
  assert.equal(externalCalls.at(-1).options.redirect, "error");
  assert.equal(stored.length, 2);
  assert.deepEqual(stored[1].data, png);
});
