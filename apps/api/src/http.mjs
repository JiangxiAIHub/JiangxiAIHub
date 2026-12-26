import { createServer } from "node:http";
import { apiBodyLimit } from "./limits.mjs";
export function serve({ handle, env = process.env }) {
  const origin = env.PUBLIC_ORIGIN || "http://127.0.0.1:3000";
  return createServer(async (req, res) => {
    try {
      if (
        !req.url?.startsWith("/") ||
        req.url.startsWith("//") ||
        req.url.includes("\\")
      ) {
        res.writeHead(400);
        return res.end();
      }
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
      const headers = new Headers();
      for (const name of [
        "accept",
        "cookie",
        "origin",
        "content-type",
        "sec-fetch-site",
        "if-match",
        "x-profile-owner",
      ])
        if (typeof req.headers[name] === "string")
          headers.set(name, req.headers[name]);
      const result = await handle(
        new Request(origin + req.url, {
          method: req.method,
          headers,
          body: bytes ? Buffer.concat(chunks) : undefined,
        })
      );
      for (const [k, v] of result.headers)
        if (k !== "set-cookie") res.setHeader(k, v);
      const cookies = result.headers.getSetCookie();
      if (cookies.length) res.setHeader("set-cookie", cookies);
      res.statusCode = result.status;
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      res.writeHead(500, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end('{"error":"server_error"}');
    }
  });
}
