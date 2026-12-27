import { createRequestHandler } from "@remix-run/server-runtime";
import { createApp } from "../apps/api/src/app.mjs";
import { apiBodyLimit } from "../apps/api/src/limits.mjs";
import manifest from "../apps/api/content/public-pages.json" with { type: "json" };
import inventory from "./generated/inventory.json" with { type: "json" };
import * as build from "../apps/web/build/server/index.js";

export const PUBLIC_ORIGIN = "https://jiangxiai.d1v.ai";
const SEED_SOURCE = () => ({
  manifest: structuredClone(manifest),
  assets: structuredClone(inventory),
});

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, no-transform",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const failure = (status, error) =>
  Response.json({ error }, { status, headers: PRIVATE_HEADERS });

// Cloudflare limits individual bindings. Only explicit authenticated seed import
// reads this optional operator-supplied mapping; normal site reads use the DB.
export function mediaMapBinding(bindings) {
  const direct = bindings.EDITORIAL_MEDIA_MAP_JSON;
  const count = bindings.EDITORIAL_MEDIA_MAP_JSON_PART_COUNT;
  if (count === undefined || count === "") return direct;
  if ((direct !== undefined && direct !== "") ||
      typeof count !== "string" || !/^[1-9][0-9]?$/.test(count) || Number(count) > 32)
    throw new Error("Invalid media map configuration");
  const parts = [];
  let bytes = 0;
  for (let i = 1; i <= Number(count); i++) {
    const part = bindings["EDITORIAL_MEDIA_MAP_JSON_PART_" + i];
    if (typeof part !== "string" || !part) throw new Error("Invalid media map configuration");
    const size = new TextEncoder().encode(part).byteLength;
    if (size > 4096 || (bytes += size) > 131072) throw new Error("Media map too large");
    parts.push(part);
  }
  return parts.join("");
}

function scopedEnv(bindings) {
  // An origin is an explicit deployment setting, never an untrusted Host header.
  if (bindings.PUBLIC_ORIGIN !== PUBLIC_ORIGIN ||
      typeof bindings.DATABASE_URL !== "string" || !bindings.DATABASE_URL ||
      typeof bindings.AUTH_SECRET !== "string" ||
      new TextEncoder().encode(bindings.AUTH_SECRET).byteLength < 32)
    throw new Error("Deployment is not configured");
  const env = {
    NODE_ENV: "production",
    PUBLIC_ORIGIN,
    DATABASE_URL: bindings.DATABASE_URL,
    AUTH_SECRET: bindings.AUTH_SECRET,
    D1V_OAUTH_ISSUER: bindings.D1V_OAUTH_ISSUER,
    // The provider must add this host without replacing existing callbacks.
    // Until the operator verifies it, only email sign-in is advertised.
    D1V_OAUTH_CLIENT_ID: bindings.D1V_OAUTH_CALLBACK_VERIFIED === "1"
      ? bindings.D1V_OAUTH_CLIENT_ID : undefined,
    D1V_OAUTH_CLIENT_SECRET: bindings.D1V_OAUTH_CALLBACK_VERIFIED === "1"
      ? bindings.D1V_OAUTH_CLIENT_SECRET : undefined,
    RESEND_API_KEY: bindings.RESEND_API_KEY,
    RESEND_FROM_EMAIL: bindings.RESEND_FROM_EMAIL,
    REQUIRE_D1V_STORAGE: bindings.REQUIRE_D1V_STORAGE,
    MEDIA_DELIVERY: bindings.MEDIA_DELIVERY,
  };
  Object.defineProperty(env, "EDITORIAL_MEDIA_MAP_JSON", {
    get() { return mediaMapBinding(bindings); },
  });
  return env;
}

async function limitedBody(request, path) {
  if (!request.body) return null;
  const limit = apiBodyLimit(path, request.method);
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > limit) throw new RangeError("body");
  const reader = request.body.getReader();
  let bytes = 0;
  const parts = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new RangeError("body");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return bytes ? Buffer.concat(parts, bytes) : null;
}

function withHeaders(response, fields) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(fields)) headers.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// Only a test entrypoint injects synthetic DB/provider factories. The deployed
// entry always supplies the real Neon factory. No env switch enables a mock.
export function createWorkerFetch({ openDatabase, fetchUpstream = () => fetch }) {
  const editorialSlots = new WeakMap();
  const remix = createRequestHandler(build, "production");
  return async function fetchHandler(incoming, bindings) {
    const url = new URL(incoming.url);
    if (url.origin !== PUBLIC_ORIGIN) return failure(421, "invalid_origin");
    const path = url.pathname + url.search;
    if (!path.startsWith("/") || path.startsWith("//") || /[\\\r\n]/.test(path))
      return failure(400, "invalid_path");
    let env;
    try { env = scopedEnv(bindings); } catch { return failure(503, "service_unavailable"); }

    const isAPI = url.pathname.startsWith("/api/");
    let request = incoming;
    if (isAPI) {
      let body;
      try { body = await limitedBody(incoming, path); }
      catch (error) {
        return failure(error instanceof RangeError ? 413 : 400, "invalid_body");
      }
      request = new Request(url.href, {
        method: incoming.method,
        headers: incoming.headers,
        ...(body && !["GET", "HEAD"].includes(incoming.method) ? { body } : {}),
      });
    }
    let db;
    try {
      // A fresh Neon Pool is bound to this request, never retained in isolate
      // state. The API service and all Remix loaders are finished before close.
      db = await openDatabase(env, bindings);
      if (isAPI && url.pathname === "/api/health" && request.method === "GET") {
        // Prove actual persistent DB connectivity without writes or data readback.
        await db.prepare("SELECT 1 AS ok").get();
        return Response.json({ status: "ok" }, { headers: PRIVATE_HEADERS });
      }
      // Bindings can differ by deployment. Never share DB handles or promises;
      // the only isolate data is a validated public CMS value checked by revision.
      let slot = editorialSlots.get(bindings);
      if (!slot) editorialSlots.set(bindings, slot = {});
      const handle = await createApp({
        publicReads: {slot, requestScoped: true},
        db, env, fetchImpl: fetchUpstream(bindings),
        initializeSchema: false, // Existing approved DB; no deploy-time DDL/seed.
        seedSource: SEED_SOURCE,
      });
      if (isAPI) {
        const response = await handle(request);
        return withHeaders(response, {
          "X-Content-Type-Options": "nosniff",
          ...(!url.pathname.startsWith("/api/public/") ? PRIVATE_HEADERS : {}),
        });
      }
      const response = await remix(request, { internalAPI: handle, publicOrigin: PUBLIC_ORIGIN });
      return withHeaders(response, PRIVATE_HEADERS);
    } catch {
      // Never print connection URL, provider details, OTP or request/query data.
      return failure(503, "service_unavailable");
    } finally {
      if (db) {
        try { await db.close(); }
        catch { console.warn("community database connection close failed"); }
      }
    }
  };
}
