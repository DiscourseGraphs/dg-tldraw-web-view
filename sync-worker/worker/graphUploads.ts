import { error, type IRequest } from "itty-router";

/*
 * A room's own node list: a converted node store (graph.json) that a room points at from its
 * document meta (`dgGraph`). Stored in the same R2 bucket as images, under graphs/. Write once: a
 * new import uploads a new file and repoints the room, so a link to an old list keeps working.
 */

/** Larger than any graph so far (LIVES: 14 MB) with room to grow. */
const MAX_BYTES = 50 * 1024 * 1024;

const objectName = (graphId: string) => `graphs/${graphId.replace(/[^a-zA-Z0-9_-]+/g, "_")}.json`;

export async function handleGraphUpload(request: IRequest, env: Env) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("application/json")) return error(400, "Node lists must be application/json");
  const length = Number(request.headers.get("content-length") ?? "NaN");
  if (!Number.isFinite(length)) return error(411, "Content-Length required");
  if (length > MAX_BYTES) return error(413, `Node lists are limited to ${MAX_BYTES / 1024 / 1024} MB`);

  const name = objectName(request.params.graphId);
  if (await env.TLDRAW_BUCKET.head(name)) return error(409, "Node list already exists");
  await env.TLDRAW_BUCKET.put(name, request.body, { httpMetadata: { contentType: "application/json" } });
  return { ok: true };
}

export async function handleGraphDownload(request: IRequest, env: Env) {
  const object = await env.TLDRAW_BUCKET.get(objectName(request.params.graphId));
  if (!object) return error(404);
  const headers = new Headers();
  headers.set("content-type", "application/json");
  // Write once, so cache for good. CORS is set here, as for images, so cached copies carry it too.
  headers.set("cache-control", "public, max-age=31536000, immutable");
  headers.set("etag", object.httpEtag);
  headers.set("access-control-allow-origin", "*");
  headers.set("content-security-policy", "default-src 'none'");
  headers.set("x-content-type-options", "nosniff");
  return new Response(object.body, { headers });
}
