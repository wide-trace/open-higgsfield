import { publicBlobUploader } from "@/generation/blob-storage";
import { createRestHandler } from "@/rest/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handle = createRestHandler(publicBlobUploader("rest"));

export { handle as GET, handle as POST, handle as DELETE, handle as PUT, handle as PATCH };
