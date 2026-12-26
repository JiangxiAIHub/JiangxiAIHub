import express from "express";
import { createRequestHandler } from "@remix-run/node";
import { Readable } from "node:stream";
import { resolve } from "node:path";
import { proxyApi } from "./proxy.mjs";
import * as build from "./build/server/index.js";
const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
app.use(proxyApi);
app.use(
  "/assets",
  express.static(resolve("build/client/assets"), {
    immutable: true,
    maxAge: "1y",
    index: false,
    redirect: false,
  })
);
app.use(
  express.static(resolve("build/client"), {
    maxAge: "1h",
    index: false,
    redirect: false,
  })
);
const handler = createRequestHandler(
  build,
  process.env.NODE_ENV || "production"
);
app.use(async (req, res) => {
  try {
    const origin = process.env.PUBLIC_ORIGIN || "http://127.0.0.1:3000";
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers))
      if (typeof value === "string") headers.set(key, value);
    const writable = req.method !== "GET" && req.method !== "HEAD";
    const request = new Request(origin + req.originalUrl, {
      headers,
      method: req.method,
      body: writable ? Readable.toWeb(req) : undefined,
      ...(writable ? { duplex: "half" } : {}),
    });
    const response = await handler(request);
    for (const [k, v] of response.headers)
      if (k !== "set-cookie") res.set(k, v);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.set("set-cookie", cookies);
    // All documents and Remix data can be personalized, including client route transitions.
    res.set("Cache-Control", "private, no-store");
    res.vary("Cookie");
    res.status(response.status);
    if (!response.body || req.method === "HEAD") res.end();
    else
      Readable.fromWeb(response.body)
        .on("error", () => res.destroy())
        .pipe(res);
  } catch {
    res.status(500).end("Service temporarily unavailable");
  }
});
const server = app.listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("Remix frontend ready")
);
for (const sig of ["SIGINT", "SIGTERM"])
  process.once(sig, () => server.close());
