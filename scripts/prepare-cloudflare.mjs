import { readFile, writeFile, cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { collectAssets } from "../apps/api/src/content/index.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generated = path.join(root, "cloudflare/generated");
const client = path.join(root, "apps/web/build/client");
const assets = path.join(generated, "public");
await rm(generated, { recursive: true, force: true });
await mkdir(generated, { recursive: true });
await cp(client, assets, {
  recursive: true, dereference: true,
  filter: (source) => !path.relative(client, source).split(path.sep).some(
    (part) => part.startsWith(".") || part.endsWith(".map")
  ),
});
const inventory = await collectAssets({ rootDir: root });
for (const item of inventory) {
  const bytes = await readFile(path.join(assets, item.path.slice(1)));
  if (bytes.byteLength !== item.size ||
      createHash("sha256").update(bytes).digest("hex") !== item.sha256)
    throw new Error("Cloudflare media bytes diverged: " + item.path);
}
await writeFile(path.join(generated, "inventory.json"), JSON.stringify(inventory, null, 2));
await writeFile(path.join(assets, "_headers"), [
  "/*",
  "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: strict-origin-when-cross-origin",
  "/assets/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "/favicon.ico",
  "  Cache-Control: public, max-age=3600, must-revalidate",
  "/brand/community-touch.png",
  "  Cache-Control: public, max-age=3600, must-revalidate",
  "/favicon.svg",
  "  Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "",
].join("\n"));
console.log("Cloudflare public assets prepared; " + inventory.length + " original media hashes verified");
