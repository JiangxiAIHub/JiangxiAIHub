// D1V preview uses the documented Vercel web-standard fetch handler. API and
// Remix stay separate modules; only their transport shares a function instance.
import { createRequestHandler } from "@remix-run/node";
import { createApp } from "../apps/api/src/app.mjs";
import { openDatabase } from "../apps/api/src/db.mjs";
import { apiBodyLimit } from "../apps/api/src/limits.mjs";
import * as build from "../apps/web/build/server/index.js";

const handlerKey = Symbol.for("jiangxi.community.internal-api");
function canonicalOrigin(env) {
  let value = env.PUBLIC_ORIGIN;
  if (!value) {
    // These are platform-provided registered origins, not request input. Never
    // choose the production sibling by default; dev environments may provide
    // more than one origin, so ambiguity must be explicitly configured.
    const candidates =
      (env.D1V_OAUTH_APP_ORIGINS || "").match(
        /https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?/g
      ) || [];
    const previews = [
      ...new Set(candidates.filter((s) => /-dev\.d0v\.xyz$/.test(s))),
    ];
    if (previews.length === 1) value = previews[0];
    else if (!candidates.length && env.VERCEL_URL)
      value = "https://" + env.VERCEL_URL;
  }
  if (!value)
    throw new Error(
      "Configure PUBLIC_ORIGIN with the verified deployment origin"
    );
  const u = new URL(value);
  if (u.protocol !== "https:" || value !== u.origin)
    throw new Error("PUBLIC_ORIGIN must be an HTTPS origin");
  return u.origin;
}

async function limitBody(request, path) {
  const limit = apiBodyLimit(path, request.method);
  if (!request.body) return null;
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > limit)
    throw new RangeError("body");
  const parts = [];
  let total = 0;
  for await (const part of request.body) {
    total += part.length;
    if (total > limit) throw new RangeError("body");
    parts.push(Buffer.from(part));
  }
  return total ? Buffer.concat(parts) : null;
}
const failure = (status, error) =>
  Response.json(
    { error },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    }
  );
export async function makeHandler({
  env = process.env,
  db: existing,
  fetchImpl = fetch,
  serverBuild = build,
} = {}) {
  const publicOrigin = canonicalOrigin(env);
  if (!existing && !env.DATABASE_URL)
    throw new Error("Dedicated persistent DATABASE_URL is required");
  if (!env.AUTH_SECRET || Buffer.byteLength(env.AUTH_SECRET) < 32)
    throw new Error("Configure a dedicated AUTH_SECRET");
  // Remix loaders use the trusted in-process seam. The module lives in a
  // single isolated Vercel app/function; never derive origin from Host.
  process.env.PUBLIC_ORIGIN = publicOrigin;
  const db = existing || (await openDatabase(env));
  let handle;
  try {
    handle = await createApp({
      db,
      env: { ...env, PUBLIC_ORIGIN: publicOrigin, NODE_ENV: "production" },
      fetchImpl,
    });
  } catch (error) {
    if (!existing) await db.close();
    throw error;
  }
  globalThis[handlerKey] = handle;
  const remix = createRequestHandler(serverBuild, "production");
  return async function requestHandler(incoming) {
    try {
      const u = new URL(incoming.url),
        path = u.pathname + u.search;
      if (
        !path.startsWith("/") ||
        path.startsWith("//") ||
        /[\\\r\n]/.test(path)
      )
        return failure(400, "invalid_path");
      const url = publicOrigin + path;
      if (u.pathname.startsWith("/api/")) {
        let body;
        try {
          body = await limitBody(incoming, path);
        } catch (error) {
          if (error instanceof RangeError) return failure(413, "too_large");
          throw error;
        }
        return await handle(
          new Request(url, {
            method: incoming.method,
            headers: incoming.headers,
            ...(body && !["GET", "HEAD"].includes(incoming.method)
              ? { body }
              : {}),
          })
        );
      }
      const response = await remix(new Request(url, incoming));
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      headers.set("Vary", "Cookie");
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } catch {
      return failure(500, "service_unavailable");
    }
  };
}
let pending;
async function serve(request) {
  try {
    // Lazily create one PostgreSQL pool per warm instance. A failed cold
    // start can be retried; no demo SQLite fallback and no automatic seed.
    pending ||= makeHandler().catch((error) => {
      pending = undefined;
      throw error;
    });
    return await (
      await pending
    )(request);
  } catch {
    return failure(503, "service_unavailable");
  }
}
export default { fetch: serve };
