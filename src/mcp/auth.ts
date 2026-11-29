import { createPublicKey, verify } from "node:crypto";
import type { JsonWebKeyInput } from "node:crypto";

export const MCP_SCOPE = "higgsfield:use";

type AuthConfig = {
  resource: string;
  issuer: string;
  jwksUrl: string;
  ownerSubject: string;
};

function httpsUrl(raw: string | undefined, name: string): URL {
  const url = new URL(raw ?? "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error(`Invalid ${name}`);
  }
  return url;
}

export function readAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const resource = httpsUrl(env.MCP_PUBLIC_URL, "MCP_PUBLIC_URL");
  if (resource.pathname !== "/mcp") throw new Error("MCP_PUBLIC_URL must end in /mcp");
  const issuer = httpsUrl(env.MCP_OAUTH_ISSUER, "MCP_OAUTH_ISSUER");
  const jwks = httpsUrl(env.MCP_OAUTH_JWKS_URL, "MCP_OAUTH_JWKS_URL");
  if (jwks.origin !== issuer.origin) throw new Error("JWKS must use the issuer origin");
  const ownerSubject = env.MCP_OWNER_SUB?.trim();
  if (!ownerSubject) throw new Error("Missing MCP_OWNER_SUB");
  return { resource: resource.href, issuer: issuer.href, jwksUrl: jwks.href, ownerSubject };
}

export function resourceMetadataUrl(config: AuthConfig) {
  return new URL("/.well-known/oauth-protected-resource/mcp", config.resource).href;
}

export function resourceMetadata(config: AuthConfig) {
  return {
    resource: config.resource,
    resource_name: "OpenHiggsfield MCP",
    authorization_servers: [config.issuer],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
  };
}

type Jwk = JsonWebKeyInput["key"] & { kid?: string; alg?: string; use?: string };
let keyCache: { url: string; until: number; keys: Jwk[] } | undefined;
let keyRequest: { url: string; promise: Promise<Jwk[]> } | undefined;

async function signingKeys(url: string, fetchKeys: typeof fetch): Promise<Jwk[]> {
  if (keyCache?.url === url && keyCache.until > Date.now()) return keyCache.keys;
  if (keyRequest?.url === url) return keyRequest.promise;
  const promise = (async () => {
    const response = await fetchKeys(url, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Unable to retrieve signing keys");
    const payload = await response.json();
    if (!Array.isArray(payload?.keys)) throw new Error("Invalid signing keys");
    const keys: Jwk[] = payload.keys;
    keyCache = { url, until: Date.now() + 60_000, keys };
    return keys;
  })();
  keyRequest = { url, promise };
  try {
    return await promise;
  } finally {
    if (keyRequest?.promise === promise) keyRequest = undefined;
  }
}

export async function verifyAccessToken(
  authorization: string | null,
  config: AuthConfig,
  fetchKeys: typeof fetch = fetch,
  observeAuthorization?: (ownerMatches: boolean, scopeMatches: boolean) => void,
): Promise<"authorized" | "invalid" | "forbidden"> {
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_.-]+)$/i)?.[1];
  if (!token || token.length > 8192) return "invalid";
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) return "invalid";
  const [headerPart, claimsPart, signature] = parts;
  try {
    const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
    if (header?.alg !== "RS256" || typeof header.kid !== "string" || header.crit !== undefined) {
      return "invalid";
    }
    const claims = JSON.parse(Buffer.from(claimsPart, "base64url").toString("utf8"));
    const now = Date.now() / 1000;
    const audience = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
    if (
      claims?.iss !== config.issuer || !audience.includes(config.resource)
      || !Number.isFinite(claims.exp) || claims.exp <= now
      || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now))
    ) return "invalid";

    const keys = await signingKeys(config.jwksUrl, fetchKeys);
    const jwk = keys.find((key) => key?.kid === header.kid && key.kty === "RSA"
      && (!key.alg || key.alg === "RS256") && (!key.use || key.use === "sig"));
    if (!jwk) return "invalid";
    const key = createPublicKey({ key: jwk, format: "jwk" });
    if (!verify("RSA-SHA256", Buffer.from(`${headerPart}.${claimsPart}`), key, Buffer.from(signature, "base64url"))) {
      return "invalid";
    }
    const ownerMatches = claims.sub === config.ownerSubject;
    const scopeMatches = typeof claims.scope === "string" && claims.scope.split(/\s+/).includes(MCP_SCOPE);
    if (!ownerMatches || !scopeMatches) observeAuthorization?.(ownerMatches, scopeMatches);
    return ownerMatches && scopeMatches ? "authorized" : "forbidden";
  } catch {
    return "invalid";
  }
}
