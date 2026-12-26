import { RemixServer } from "@remix-run/react";
import { renderToString } from "react-dom/server";

// All route loaders resolve before render. For this editorial site a buffered
// UTF-8 document also avoids the observed React 18/Node 24 streaming bridge
// corruption (NUL bytes at boundaries in Chinese text). Do not silently strip
// those bytes: generate a fresh string and encode it exactly once.
export default function entry(request, status, headers, context) {
  const document = renderToString(
    <RemixServer context={context} url={request.url} />
  );
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response("<!DOCTYPE html>" + document, { status, headers });
}
