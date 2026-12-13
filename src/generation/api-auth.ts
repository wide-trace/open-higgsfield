import { timingSafeEqual } from "node:crypto";

export function authorizeApiRequest(request: Request): boolean {
  const configured = process.env.API_ACCESS_KEY;
  if (!configured || configured.length < 32) return false;
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return false;
  const supplied = Buffer.from(match[1], "utf8");
  const expected = Buffer.from(configured, "utf8");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
export function unauthorized() {
  return Response.json({ error: { code: "unauthorized", message: "A valid Bearer API key is required." } }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
}
