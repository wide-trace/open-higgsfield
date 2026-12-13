import { authorizeApiRequest, unauthorized } from "@/generation/api-auth";
import { MODELS } from "@/generation/catalog";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!authorizeApiRequest(request)) return unauthorized();
  return Response.json({
    models: MODELS.filter((model) => model.surface === "video").map((model) => ({
      id: model.id, name: model.label, settings: model.settings, media_roles: model.roles,
    })),
  });
}
