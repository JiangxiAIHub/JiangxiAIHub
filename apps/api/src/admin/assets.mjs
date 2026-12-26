import { createHash } from "node:crypto";
import { validPath } from "../content/validate.mjs";
import { fail } from "./store.mjs";
const BASE = "https://storage.d1v.ai/public/files/",
  MIMES = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
  },
  MAX = 12 * 1024 * 1024;
function matches(b, m) {
  if (m === "image/png")
    return (
      b.length >= 24 &&
      b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      b.subarray(12, 16).toString() === "IHDR"
    );
  if (m === "image/jpeg")
    return (
      b.length >= 8 &&
      b[0] === 255 &&
      b[1] === 216 &&
      b[2] === 255 &&
      b.at(-2) === 255 &&
      b.at(-1) === 217
    );
  return (
    m === "image/webp" &&
    b.length >= 20 &&
    b.subarray(0, 4).toString() === "RIFF" &&
    b.subarray(8, 12).toString() === "WEBP"
  );
}
export async function verifyAsset(input, fetchImpl) {
  const { path, action, value } = input,
    fileId = value?.fileId,
    mime =
      typeof path === "string"
        ? MIMES[path.split(".").at(-1).toLowerCase()]
        : null;
  if (
    !validPath(path) ||
    !path.startsWith("/img/") ||
    !mime ||
    !value ||
    Object.keys(value).length !== 1 ||
    typeof fileId !== "string" ||
    !/^[a-zA-Z0-9._-]{1,256}$/.test(fileId) ||
    fileId === "." ||
    fileId === ".."
  )
    fail(422, "validation", {
      message: "仅支持已上传的 d1v PNG/JPEG/WebP 公共文件 ID，不接受任意 URL。",
    });
  if (action === "update" && input.confirmReplace !== true)
    fail(409, "replace_confirmation_required");
  const url = BASE + encodeURIComponent(fileId);
  try {
    // Fixed trusted object host; no credentials. D1V answers public files
    // with one redirect to a signed Cloudflare R2 URL: follow exactly that hop.
    let response = await fetchImpl(url, {
      redirect: "manual",
      credentials: "omit",
      headers: { Accept: mime },
      signal: AbortSignal.timeout(12000),
    });
    if (response.status >= 300 && response.status < 400) {
      const target = new URL(response.headers.get("Location") || "", url);
      if (
        target.protocol !== "https:" ||
        target.username ||
        target.password ||
        !target.hostname.endsWith(".r2.cloudflarestorage.com")
      )
        fail(422, "asset_verification_failed");
      response = await fetchImpl(target.href, {
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(12000),
      });
      if (response.redirected) fail(422, "asset_verification_failed");
    } else if (response.redirected || (response.url && response.url !== url))
      fail(422, "asset_verification_failed");
    if (
      !response.ok ||
      response.headers
        .get("Content-Type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== mime ||
      Number(response.headers.get("Content-Length")) > MAX ||
      !response.body
    )
      fail(422, "asset_verification_failed");
    const reader = response.body.getReader(),
      hash = createHash("sha256"),
      chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((size += value.length) > MAX) {
          await reader.cancel();
          fail(413, "asset_too_large");
        }
        hash.update(value);
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (!matches(Buffer.concat(chunks, size), mime))
      fail(422, "asset_verification_failed");
    return { path, fileId, url, mime, size, sha256: hash.digest("hex") };
  } catch (err) {
    if (err?.code && err?.status) throw err;
    fail(422, "asset_verification_failed", {
      message: "无法匿名读取并校验此 d1v 文件；请确认文件已公开且格式正确。",
    });
  }
}
