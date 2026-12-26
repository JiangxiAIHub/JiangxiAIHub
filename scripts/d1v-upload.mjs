// Actual D1V upload, deliberately operator-only. Follows the official Storage
// init → signed PUT → complete protocol. Never upload credentials or send an
// authenticated request to the signed object-storage URL.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  lstat,
  readFile,
  writeFile,
  rename,
  unlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stageAssets, verifyAssets, objectName } from "./d1v-storage.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const providerOrigin = "https://storage.d1v.ai";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const validId = (v) =>
  typeof v === "string" &&
  /^[A-Za-z0-9._-]{1,256}$/.test(v) &&
  v !== "." &&
  v !== "..";
export function assertProject(env, projectId, confirmed) {
  if (
    !confirmed ||
    typeof projectId !== "string" ||
    !projectId.trim() ||
    env.D1V_PROJECT_ID !== projectId
  )
    throw Error(
      "Explicit matching D1V development project and public-upload confirmation required"
    );
  if (
    (env.STORAGE_BASE_URL || "").replace(/\/$/, "") !== providerOrigin ||
    !env.STORAGE_API_KEY
  )
    throw Error("Project-scoped official D1V Storage environment required");
}
function signedTarget(value) {
  const u = new URL(value);
  const host = u.hostname.toLowerCase();
  const recognized =
    host === "storage.d1v.ai" ||
    host.endsWith(".d1v.ai") ||
    host.endsWith(".r2.cloudflarestorage.com") ||
    host === "r2.cloudflarestorage.com" ||
    /(?:^|\.)s3[.-][a-z0-9.-]+\.amazonaws\.com$/.test(host) ||
    host === "s3.amazonaws.com";
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !recognized ||
    !u.search
  )
    throw Error("Unrecognized signed object-storage URL; no bytes sent");
  return u;
}
function putHeaders(data, target, mime) {
  const headers = { "Content-Type": mime };
  const supplied = data.uploadHeaders;
  if (
    supplied !== undefined &&
    (!supplied || typeof supplied !== "object" || Array.isArray(supplied))
  )
    throw Error("Unexpected signed upload headers");
  for (const [key, value] of Object.entries(supplied || {})) {
    const name = key.toLowerCase();
    if (name === "host" && value === target.host) continue;
    if (name === "content-type" && value === mime) continue;
    // Official documented single-part upload signs Host only. Fail rather
    // than forward an unknown header or a credential to object storage.
    throw Error("Unexpected signed upload header; no bytes sent");
  }
  return headers;
}
async function writeAtomic(path, value) {
  const temp = path + "." + randomUUID() + ".tmp";
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  await rename(temp, path);
}
async function readExisting(path) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > 1024 * 1024)
      throw Error("Unsafe receipt file");
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
async function post(fetchImpl, env, endpoint, body) {
  const res = await fetchImpl(providerOrigin + endpoint, {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(30000),
    headers: {
      Authorization: "Bearer " + env.STORAGE_API_KEY,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });
  if (
    !res.ok ||
    res.redirected ||
    (res.url && new URL(res.url).origin !== providerOrigin)
  )
    throw Error("Storage API did not confirm the operation");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > 1024 * 1024)
    throw Error("Unexpected Storage API response");
  const result = JSON.parse(bytes.toString("utf8"));
  if (!result?.data || typeof result.data !== "object")
    throw Error("Unrecognized Storage API response");
  return result.data;
}
export async function uploadInventory({
  inventory,
  stageDir,
  stateDir,
  env,
  projectId,
  confirmed,
  fetchImpl = fetch,
  // Optional private file names so other operator scripts can keep their own
  // journal; defaults preserve the original migration's files.
  journalName = "d1v-upload-receipts.json",
  lockName = "d1v-upload.lock",
  mapName = "d1v-assets.json",
}) {
  assertProject(env, projectId, confirmed);
  if (
    !Array.isArray(inventory?.assets) ||
    !inventory.assets.length ||
    !Array.isArray(inventory?.objects)
  )
    throw Error("A curated staging inventory is required");
  const byHash = new Map();
  for (const a of inventory.assets) {
    if (
      !/^[a-f0-9]{64}$/.test(a.sha256) ||
      !Number.isSafeInteger(a.size) ||
      a.size < 1 ||
      a.size > 20 * 1024 * 1024
    )
      throw Error("Invalid inventoried bytes");
    const name = objectName(a);
    if (!/^[a-f0-9]{64}\.(png|jpg|webp|svg)$/.test(name) || a.object !== name)
      throw Error("Invalid staged file name");
    const existing = byHash.get(a.sha256);
    if (existing && (existing.size !== a.size || existing.mime !== a.mime))
      throw Error("Conflicting source aliases");
    byHash.set(a.sha256, a);
  }
  if (byHash.size !== inventory.objects.length)
    throw Error("Incorrect unique inventory");
  const identity = sha(JSON.stringify(inventory.assets));
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  if (!(await lstat(stateDir)).isDirectory())
    throw Error("Unsafe state directory");
  const lock = join(stateDir, lockName),
    journalPath = join(stateDir, journalName);
  await writeFile(
    lock,
    "Upload in progress; inspect receipts before removing a stale lock.\n",
    { flag: "wx", mode: 0o600 }
  );
  try {
    const old = await readExisting(journalPath);
    const journal = old || {
      version: 1,
      projectId,
      inventoryHash: identity,
      objects: [],
    };
    if (
      journal.version !== 1 ||
      journal.projectId !== projectId ||
      journal.inventoryHash !== identity ||
      !Array.isArray(journal.objects)
    )
      throw Error(
        "Existing receipt belongs to another project or inventory; archive and reconcile it"
      );
    const rows = new Map();
    for (const row of journal.objects) {
      if (
        !byHash.has(row.sha256) ||
        rows.has(row.sha256) ||
        !["initializing", "pending", "verified"].includes(row.state) ||
        (row.state !== "initializing" && !validId(row.fileId))
      )
        throw Error("Invalid resume receipt");
      rows.set(row.sha256, row);
    }
    let uploaded = 0;
    for (const [digest, asset] of byHash) {
      const bytes = await readFile(join(stageDir, asset.object));
      if (bytes.length !== asset.size || sha(bytes) !== digest)
        throw Error("Staged bytes differ from authorized inventory");
      let row = rows.get(digest);
      if (row) {
        if (!validId(row.fileId))
          throw Error(
            "An earlier initialization is unresolved; reconcile the digest in Storage before retrying"
          );
        // Only anonymous byte-for-byte success resolves an existing pending
        // upload. Never create a duplicate object if the previous request's
        // result is uncertain.
        await verifyAssets(
          [asset],
          { version: 1, objects: [{ sha256: digest, fileId: row.fileId }] },
          fetchImpl
        );
        row.state = "verified";
        await writeAtomic(journalPath, journal);
        continue;
      }
      row = { sha256: digest, state: "initializing" };
      journal.objects.push(row);
      rows.set(digest, row);
      await writeAtomic(journalPath, journal);
      const init = await post(fetchImpl, env, "/api/files/upload/init", {
        filename: asset.object,
        size: asset.size,
        mimeType: asset.mime,
        visibility: "public",
      });
      if (
        !validId(init.fileId) ||
        typeof init.sessionId !== "string" ||
        !init.sessionId ||
        init.sessionId.length > 512 ||
        typeof init.uploadUrl !== "string"
      )
        throw Error("Invalid upload initialization receipt");
      row.state = "pending";
      row.fileId = init.fileId;
      await writeAtomic(journalPath, journal);
      const target = signedTarget(init.uploadUrl);
      const put = await fetchImpl(target.href, {
        method: "PUT",
        body: bytes,
        headers: putHeaders(init, target, asset.mime),
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(60000),
      });
      if (!put.ok || put.redirected)
        throw Error("Signed PUT was not confirmed; no blind duplicate retry");
      const completion = await post(
        fetchImpl,
        env,
        "/api/files/upload/complete",
        { sessionId: init.sessionId }
      );
      if (
        !completion.file ||
        typeof completion.file !== "object" ||
        (completion.file.id !== undefined &&
          completion.file.id !== row.fileId) ||
        (completion.file.fileId !== undefined &&
          completion.file.fileId !== row.fileId) ||
        (completion.file.visibility !== undefined &&
          completion.file.visibility !== "public")
      )
        throw Error("Unrecognized completion receipt");
      await verifyAssets(
        [asset],
        { version: 1, objects: [{ sha256: digest, fileId: row.fileId }] },
        fetchImpl
      );
      row.state = "verified";
      uploaded++;
      await writeAtomic(journalPath, journal);
    }
    const ids = {
      version: 1,
      objects: journal.objects.map(({ sha256, fileId }) => ({
        sha256,
        fileId,
      })),
    };
    const map = await verifyAssets(inventory.assets, ids, fetchImpl);
    if (mapName !== null) {
      const mapPath = join(stateDir, mapName);
      const previous = await readExisting(mapPath);
      if (previous && JSON.stringify(previous) !== JSON.stringify(map))
        throw Error(
          "A different verified map already exists; archive it explicitly"
        );
      if (!previous)
        await writeFile(mapPath, JSON.stringify(map, null, 2) + "\n", {
          flag: "wx",
          mode: 0o600,
        });
    }
    return {
      paths: map.assets.length,
      unique: byHash.size,
      newUploads: uploaded,
      bytes: [...byHash.values()].reduce((n, a) => n + a.size, 0),
    };
  } finally {
    await unlink(lock);
  }
}
async function main() {
  const args = process.argv.slice(2);
  if (
    args.length !== 3 ||
    args[0] !== "--project-id" ||
    args[2] !== "--confirm-public"
  )
    throw Error(
      "Usage: node scripts/d1v-upload.mjs --project-id <development-project> --confirm-public"
    );
  const envPath = join(root, ".env");
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  assertProject(process.env, args[1], true);
  const stageDir = join(root, ".data", "d1v-upload"),
    stateDir = join(root, ".data");
  const inventory = await stageAssets(root, stageDir);
  const receipt = await uploadInventory({
    inventory,
    stageDir,
    stateDir,
    env: process.env,
    projectId: args[1],
    confirmed: true,
  });
  console.log(
    "Verified Storage receipt: " +
      JSON.stringify(receipt) +
      ". No database writes; private map is .data/d1v-assets.json."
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
      "D1V media migration stopped. Check the exact project configuration and private local upload receipts; do not retry unresolved initialization blindly. No database write attempted."
    );
    process.exitCode = 1;
  }
}
