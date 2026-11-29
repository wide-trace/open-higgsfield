import { MCP_SCOPE, readAuthConfig, resourceMetadataUrl, verifyAccessToken } from "./auth";
import { BodyTooLarge, readBytes } from "./media";
import { executeTool, tools } from "./tools";
import { GenerationDisabledError, HiggsfieldRequestError, ServiceConfigurationError } from "../generation/service-errors";

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const CURRENT = "2026-07-28";
const VERSION_META = "io.modelcontextprotocol/protocolVersion";
const serverInfo = { name: "open-higgsfield", version: "1.0.0" };
const capabilities = { tools: {} };
const discoveryMethods = new Set(["initialize", "server/discover", "tools/list", "notifications/initialized", "ping"]);
const diagnosticMethods = new Set([...discoveryMethods, "tools/call"]);
type ToolArguments = Parameters<typeof executeTool>;
type RpcId = string | number | null;
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}
function failure(id: RpcId, code: number, message: string, status = 200, data?: unknown) {
  return json({ jsonrpc: "2.0", id, error: { code, message, data } }, status);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function createMcpHandler(
  save: ToolArguments[2],
  env: NodeJS.ProcessEnv = process.env,
  fetchRemote: typeof fetch = fetch,
) {
  async function handle(request: Request, observeMethod: (method: string) => void): Promise<Response> {
    let config: ReturnType<typeof readAuthConfig>;
    try {
      config = readAuthConfig(env);
    } catch {
      return new Response(null, { status: 503, headers });
    }
    const origin = request.headers.get("Origin");
    if (origin !== null && origin !== new URL(config.resource).origin) {
      return new Response(null, { status: 403, headers });
    }

    const authorization = request.headers.get("Authorization");
    const publicDiscovery = env.MCP_PUBLIC_DISCOVERY === "true";
    if (publicDiscovery && request.method !== "POST") {
      return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
    }
    const challenge = 'Bearer resource_metadata="' + resourceMetadataUrl(config) + '", scope="' + MCP_SCOPE + '"';
    const checkAuth = () => verifyAccessToken(authorization, config, fetchRemote,
      env.MCP_DIAGNOSTICS === "true" ? (ownerMatches, scopeMatches) => {
        console.info("[mcp-authorization]", JSON.stringify({ ownerMatches, scopeMatches }));
      } : undefined);
    const reject = (auth: "invalid" | "forbidden") => {
      const reason = auth === "invalid" ? "invalid_token" : "insufficient_scope";
      return new Response(null, {
        status: auth === "invalid" ? 401 : 403,
        headers: { ...headers, "WWW-Authenticate": authorization
          ? challenge + ', error="' + reason + '"' : challenge },
      });
    };
    if (!publicDiscovery) {
      const auth = await checkAuth();
      if (auth !== "authorized") return reject(auth);
    }
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
    }
    const version = request.headers.get("MCP-Protocol-Version");
    if (request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return failure(null, -32600, "Expected application/json Content-Type", 415);
    }
    const accepts = (request.headers.get("Accept") ?? "*/*").toLowerCase().split(",").map((type) => type.split(";")[0].trim());
    if (!accepts.some((type) => ["*/*", "application/*", "application/json"].includes(type))) {
      return failure(null, -32600, "Expected application/json in Accept", 406);
    }
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readBytes(request, 4_100_000)));
    } catch (error) {
      return error instanceof BodyTooLarge ? failure(null, -32600, "Request body too large", 413)
        : failure(null, -32700, "Invalid JSON", 400);
    }
    if (!record(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string"
      || (Object.hasOwn(body, "id") && typeof body.id !== "string" && typeof body.id !== "number")) {
      return failure(null, -32600, "Invalid JSON-RPC message", 400);
    }
    observeMethod(diagnosticMethods.has(body.method) ? body.method : "other");
    const id = body.id as RpcId | undefined;
    if (publicDiscovery && !discoveryMethods.has(body.method)) {
      const auth = await checkAuth();
      if (auth !== "authorized" && (authorization !== null || body.method !== "tools/call" || id === undefined)) {
        return reject(auth);
      }
    }
    const params = body.params;
    if (params !== undefined && !record(params)) return failure(id ?? null, -32602, "Invalid params");
    const meta = record(params?._meta) ? params._meta : {};
    const modern = version === CURRENT || Object.hasOwn(meta, VERSION_META);
    if (version && version !== CURRENT && !PROTOCOLS.includes(version)) {
      return failure(id ?? null, -32022, "Unsupported protocol version", 400, { supported: [CURRENT, ...PROTOCOLS], requested: version });
    }
    if (id === undefined) return new Response(null, { status: 202, headers });
    if (modern) {
      const method = request.headers.get("Mcp-Method");
      const encodedName = request.headers.get("Mcp-Name");
      const encoded = encodedName?.match(/^=\?base64\?([A-Za-z0-9+/]+={0,2})\?=$/);
      const name = encoded ? Buffer.from(encoded[1], "base64").toString("utf8") : encodedName;
      const expectedName = body.method === "resources/read" ? params?.uri : params?.name;
      if (version !== CURRENT || version !== meta[VERSION_META] || method !== body.method
        || (["tools/call", "resources/read", "prompts/get"].includes(body.method) && name !== expectedName)) {
        return failure(id, -32020, "MCP header mismatch", 400);
      }
    }
    const result = (value: Record<string, unknown>, metadata: Record<string, unknown> = {}) => json({
      jsonrpc: "2.0", id,
      result: {
        ...value,
        ...(modern && { resultType: "complete" }),
        ...((modern || Object.keys(metadata).length > 0) && {
          _meta: { ...(modern && { "io.modelcontextprotocol/serverInfo": serverInfo }), ...metadata },
        }),
      },
    });
    switch (body.method) {
      case "server/discover":
        if (!modern) return failure(id, -32601, "Method not found");
        return result({ supportedVersions: [CURRENT, ...PROTOCOLS], capabilities });
      case "initialize": {
        if (modern) return failure(id, -32601, "Method not found", 404);
        if (typeof params?.protocolVersion !== "string" || !record(params.capabilities)
          || !record(params.clientInfo) || typeof params.clientInfo.name !== "string"
          || typeof params.clientInfo.version !== "string") return failure(id, -32602, "Invalid initialization");
        return result({
          protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
          capabilities, serverInfo,
        });
      }
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools });
      case "tools/call": {
        const name = params?.name;
        if (typeof name !== "string" || !tools.some((tool) => tool.name === name)) {
          return failure(id, -32602, "Unknown tool");
        }
        if (publicDiscovery && authorization === null) {
          return result({ isError: true, content: [{ type: "text", text: "Sign in to use OpenHiggsfield." }] }, {
            "mcp/www_authenticate": [challenge + ', error="invalid_token", error_description="Sign in to use OpenHiggsfield"'],
          });
        }
        try {
          const output = await executeTool(name, params?.arguments ?? {}, save, env, fetchRemote);
          return result({ content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output });
        } catch (error) {
          const message = error instanceof Error && (error.constructor === Error
            || error instanceof GenerationDisabledError || error instanceof HiggsfieldRequestError
            || error instanceof ServiceConfigurationError) ? error.message : "Tool execution failed";
          return result({ isError: true, content: [{ type: "text", text: message }] });
        }
      }
      default:
        return failure(id, -32601, "Method not found", modern ? 404 : 200);
    }
  }

  return async (request: Request): Promise<Response> => {
    if (env.MCP_DIAGNOSTICS !== "true") return handle(request, () => {});
    let rpcMethod = "unparsed";
    const response = await handle(request, (method) => { rpcMethod = method; });
    const origin = request.headers.get("Origin");
    const protocol = request.headers.get("MCP-Protocol-Version");
    console.info("[mcp-diagnostic]", JSON.stringify({
      httpMethod: request.method,
      rpcMethod,
      status: response.status,
      authorizationPresent: request.headers.has("Authorization"),
      oauthChallenge: response.headers.has("WWW-Authenticate"),
      origin: origin === null ? "absent" : origin === "https://chatgpt.com" ? "chatgpt"
        : origin === new URL(request.url).origin ? "same-origin" : "other",
      protocol: protocol === null ? "absent" : protocol === CURRENT || PROTOCOLS.includes(protocol) ? protocol : "other",
    }));
    return response;
  };
}
