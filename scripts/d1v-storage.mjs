// Stage only curated, versioned public media and verify actual D1V anonymous
// download URLs before handing them to the transactional content importer.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, lstat, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectAssets } from "../apps/api/src/content/index.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const root = fileURLToPath(new URL("..", import.meta.url));
const publicBase = "https://storage.d1v.ai/public/files";
const fileID = /^[A-Za-z0-9._-]{1,256}$/;
const extensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};
export function objectName(asset) {
  return asset.sha256 + "." + extensions[asset.mime];
}

export async function stageAssets(rootDir, outDir) {
  const assets = await collectAssets({ rootDir });
  // No untracked, private local files or modified working-tree bytes.
  const tracked = execFileSync(
    "git",
    ["ls-tree", "-r", "HEAD", "--", "img", "favicon.svg", "favicon.png"],
    { cwd: rootDir, encoding: "utf8" }
  );
  const files = new Map(
    tracked
      .trim()
      .split("\n")
      .map((x) => {
        const [meta, path] = x.split("\t");
        return ["/" + path, meta.split(" ")[2]];
      })
  );
  if (files.size !== assets.length)
    throw new Error("Untracked or missing image");
  const objects = new Map();
  for (const asset of assets) {
    const bytes = await readFile(join(rootDir, asset.path.slice(1)));
    const blob = createHash("sha1")
      .update("blob " + bytes.length + "\0")
      .update(bytes)
      .digest("hex");
    if (
      files.get(asset.path) !== blob ||
      digest(bytes) !== asset.sha256 ||
      !extensions[asset.mime]
    )
      throw new Error("Working tree differs from tracked media");
    if (
      objects.has(asset.sha256) &&
      objects.get(asset.sha256).mime !== asset.mime
    )
      throw new Error("Mime conflict for identical bytes");
    objects.set(asset.sha256, { ...asset, object: objectName(asset) });
  }
  await mkdir(outDir, { recursive: true, mode: 0o700 });
  if (!(await lstat(outDir)).isDirectory())
    throw new Error("Staging directory must not be a symbolic link");
  // Outdated exports must not leave stale, unreviewed files in a directory
  // that an operator will upload in bulk. Never erase them automatically.
  const expected = new Set([
    "inventory.json",
    ...[...objects.values()].map((a) => a.object),
  ]);
  for (const entry of await readdir(outDir, { withFileTypes: true })) {
    if (!entry.isFile() || !expected.has(entry.name))
      throw new Error(
        "Archive the old staging directory before preparing a new inventory"
      );
  }
  for (const asset of objects.values()) {
    const target = join(outDir, asset.object),
      bytes = await readFile(join(rootDir, asset.path.slice(1)));
    if (digest(bytes) !== asset.sha256)
      throw new Error("Asset changed while staging");
    try {
      await writeFile(target, bytes, { mode: 0o600, flag: "wx" });
    } catch (error) {
      if (
        error.code !== "EEXIST" ||
        !(await lstat(target)).isFile() ||
        digest(await readFile(target)) !== asset.sha256
      )
        throw error;
    }
  }
  const inventory = {
    version: 1,
    assets: assets.map((a) => ({ ...a, object: objectName(a) })),
    objects: [...objects.values()].map(({ path, ...a }) => a),
  };
  const inventoryPath = join(outDir, "inventory.json");
  const inventoryText = JSON.stringify(inventory, null, 2) + "\n";
  try {
    await writeFile(inventoryPath, inventoryText, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (
      error.code !== "EEXIST" ||
      !(await lstat(inventoryPath)).isFile() ||
      (await readFile(inventoryPath, "utf8")) !== inventoryText
    )
      throw new Error(
        "Existing inventory differs; archive the old staging directory"
      );
  }
  return inventory;
}

export async function verifyAssets(assets, ids, fetchImpl = fetch) {
  if (ids?.version !== 1 || !Array.isArray(ids.objects))
    throw new Error("Invalid file ID inventory");
  const hashes = new Map(),
    seen = new Set();
  for (const asset of assets) {
    if (hashes.has(asset.sha256)) {
      const twin = hashes.get(asset.sha256);
      if (twin.size !== asset.size || twin.mime !== asset.mime)
        throw new Error("Inconsistent aliases");
    } else hashes.set(asset.sha256, asset);
  }
  const mapping = new Map();
  for (const row of ids.objects) {
    if (
      !hashes.has(row.sha256) ||
      mapping.has(row.sha256) ||
      typeof row.fileId !== "string" ||
      !fileID.test(row.fileId) ||
      row.fileId === "." ||
      row.fileId === ".." ||
      seen.has(row.fileId)
    )
      throw new Error("Incorrect or duplicate file ID");
    mapping.set(row.sha256, row.fileId);
    seen.add(row.fileId);
  }
  if (mapping.size !== hashes.size)
    throw new Error("Incomplete remote mapping");
  // Anonymous reads only; no token, signed URL or cookie, and no writes.
  for (const [sha, a] of hashes) {
    const url = publicBase + "/" + encodeURIComponent(mapping.get(sha));
    const res = await fetchImpl(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(30000),
      headers: { Accept: a.mime },
    });
    if (
      !res.ok ||
      (res.url && new URL(res.url).protocol !== "https:") ||
      res.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
        a.mime ||
      !res.body
    )
      throw new Error("Remote public image unavailable or wrong content type");
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > a.size) throw new Error("Remote object too large");
      hash.update(chunk);
    }
    if (size !== a.size || hash.digest("hex") !== sha)
      throw new Error("Remote image bytes do not match");
  }
  return {
    version: 1,
    assets: assets.map((a) => ({
      path: a.path,
      sha256: a.sha256,
      size: a.size,
      mediaType: a.mime,
      fileId: mapping.get(a.sha256),
      url: publicBase + "/" + encodeURIComponent(mapping.get(a.sha256)),
    })),
  };
}

async function main() {
  const [action, arg] = process.argv.slice(2);
  const dir = join(root, ".data", "d1v-upload");
  if (action === "stage" && !arg) {
    const inventory = await stageAssets(root, dir);
    console.log(
      "Staged: " +
        inventory.assets.length +
        " paths, " +
        inventory.objects.length +
        " unique objects, " +
        inventory.objects.reduce((sum, a) => sum + a.size, 0) +
        " bytes. No network writes."
    );
    return;
  }
  if (action === "verify" && arg) {
    const { assets } = await stageAssets(root, dir);
    const ids = JSON.parse(await readFile(resolve(arg), "utf8"));
    const map = await verifyAssets(assets, ids);
    const dest = join(root, ".data", "d1v-assets.json");
    await mkdir(join(root, ".data"), { recursive: true, mode: 0o700 });
    await writeFile(dest, JSON.stringify(map, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    console.log(
      "Verified anonymous public readback: " +
        map.assets.length +
        " paths. Media map saved under .data/. No database writes."
    );
    return;
  }
  throw new Error(
    "Usage: node scripts/d1v-storage.mjs stage | verify file-ids.json"
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await main();
  } catch {
    console.error(
      "Storage staging/verification failed. Check tracked assets, unique IDs, content types and public connectivity. No verified map created."
    );
    process.exitCode = 1;
  }
}
