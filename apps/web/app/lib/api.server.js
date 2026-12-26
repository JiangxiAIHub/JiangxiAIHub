import { apiURL } from "../../proxy.mjs";

// Normal self-host deployment keeps Remix and the API in two processes.
// An official Node serverless adapter can install its trusted API handler in
// this server-only slot rather than make a public-origin loopback fetch.
// The browser never sees this module or the database/auth configuration.
const handlerKey = Symbol.for("jiangxi.community.internal-api");
export async function requestAPI(path, init = {}, context) {
  // A Worker passes a trusted, server-only capability via Remix AppLoadContext.
  // Do not mutate process.env or a shared isolate's handler; parallel requests
  // must keep their own database connection and origin.
  if (typeof context?.internalAPI === "function") {
    const origin = new URL(context.publicOrigin);
    if (origin.protocol !== "https:" || origin.origin !== context.publicOrigin)
      throw new Error("PUBLIC_ORIGIN must be canonical");
    return context.internalAPI(new Request(apiURL(path, origin), init));
  }
  // Reuse the same path/origin validation in either mode.
  const fallback = apiURL(path);
  const handler = globalThis[handlerKey];
  if (typeof handler !== "function") return fetch(fallback, init);
  const origin = new URL(process.env.PUBLIC_ORIGIN);
  if (origin.origin !== process.env.PUBLIC_ORIGIN)
    throw new Error("PUBLIC_ORIGIN must be canonical");
  const request = new Request(
    new URL(fallback.pathname + fallback.search, origin),
    init
  );
  return handler(request);
}
