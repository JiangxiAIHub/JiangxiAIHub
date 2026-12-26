// The browser only contacts its own origin. The trusted API origin is server configuration,
// never request input. Limit forwarded headers, bytes, and redirects; preserve multiple cookies.
import { apiBodyLimit } from "../api/src/limits.mjs";
export const requestHeaders = [
  "accept",
  "cookie",
  "content-type",
  "origin",
  "if-match",
  "x-profile-owner",
  "sec-fetch-site",
];
export function apiURL(path, origin = process.env.API_ORIGIN || "http://127.0.0.1:4001") {
  const base = new URL(origin);
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.origin !== base.href.replace(/\/$/, "") ||
    !path.startsWith("/api/") ||
    /[\\\r\n]/.test(path)
  )
    throw new Error("Invalid API URL");
  const target = new URL(path, base);
  if (target.origin !== base.origin || !target.pathname.startsWith("/api/"))
    throw new Error("Invalid API path");
  return target;
}
export async function proxyApi(req, res, next) {
  if (!req.url?.startsWith("/api/")) return next();
  try {
    const headers = new Headers();
    for (const key of requestHeaders)
      if (typeof req.headers[key] === "string")
        headers.set(key, req.headers[key]);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > apiBodyLimit(req.url, req.method)) {
        res.writeHead(413);
        return res.end();
      }
      chunks.push(chunk);
    }
    const upstream = await fetch(apiURL(req.url), {
      method: req.method,
      headers,
      body: bytes ? Buffer.concat(chunks) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(
        req.url.startsWith("/api/admin/") ? 65000 : 18000
      ),
    });
    for (const key of [
      "content-type",
      "cache-control",
      "vary",
      "location",
      "referrer-policy",
      "x-content-type-options",
      "retry-after",
      "etag",
    ]) {
      const val = upstream.headers.get(key);
      if (val) res.setHeader(key, val);
    }
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) res.setHeader("set-cookie", cookies);
    res.statusCode = upstream.status;
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.writeHead(502, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end('{"error":"service_unavailable"}');
  }
}
