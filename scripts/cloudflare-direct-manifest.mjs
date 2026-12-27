// Prepare a deterministic, credential-free manifest for the documented
// Workers direct-upload API. This script performs no requests or deployment.
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { join, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../cloudflare/", import.meta.url));
const output = join(root, ".cloudflare/output/v1/workers/default");
const dir = join(output, "assets");
const bundle = await readFile(join(output, "bundle/index.js"));
const config = JSON.parse(await readFile(join(output, "worker.config.json"), "utf8"));
if (config.name !== "jiangxiai-hub" || config.manifest.mainModule !== "index.js")
  throw Error("Unexpected worker build");
const mime = {
  ".js": "application/javascript", ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
  ".ico": "image/x-icon", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".woff2": "font/woff2",
};
const sha256 = b => createHash("sha256").update(b).digest("hex");
const manifest = {}, files = [];
async function scan(path) {
  for (const entry of (await readdir(path, { withFileTypes: true })).sort((a,b)=>a.name.localeCompare(b.name))) {
    const f = join(path, entry.name);
    if (entry.isDirectory()) { await scan(f); continue; }
    if (!entry.isFile()) throw Error("Unexpected non-regular asset");
    // _headers is static routing metadata, not a public asset. The fallback
    // file is a Vite placeholder not referenced by Remix.
    if (entry.name.startsWith(".") || ["_headers", "_redirects", "__cloudflare_fallback_entry__"].includes(entry.name)) continue;
    const key = "/" + relative(dir, f).replaceAll("\\", "/");
    const data = await readFile(f), extension = extname(key);
    if (!mime[extension]) throw Error("Unrecognized asset type: " + key);
    // Cloudflare direct-upload docs accept this deterministic 32-hex hash.
    const hash = sha256(data.toString("base64") + extension.slice(1)).slice(0,32);
    manifest[key] = { hash, size: data.length };
    files.push({ path:key, hash, size:data.length, sha256:sha256(data), contentType:mime[extension] });
  }
}
await scan(dir);
const gzipBytes = gzipSync(bundle).byteLength;
if (gzipBytes > 3*1024*1024) throw Error("Worker exceeds the free compressed-size budget");
const generated = join(root,"generated");
await mkdir(generated,{recursive:true});
await writeFile(join(generated,"direct-upload-manifest.json"),JSON.stringify({manifest},null,2)+"\n");
await writeFile(join(generated,"direct-upload-index.json"),JSON.stringify({
  worker:config.name, mainModule:"index.js", path:"./.cloudflare/output/v1/workers/default",
  bundle:{size:bundle.byteLength,gzipBytes,sha256:sha256(bundle)},
  compatibilityDate:config.compatibilityDate, compatibilityFlags:config.compatibilityFlags,
  assetsConfig:config.assets, files,
},null,2)+"\n");
console.log("Worker direct-upload bundle: " + bundle.length + " bytes; gzip " + gzipBytes +
  "; assets " + files.length + "; " + files.reduce((sum,item)=>sum+item.size,0) + " bytes");
