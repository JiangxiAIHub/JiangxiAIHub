// Operator-only: near-losslessly re-encode public editorial images, upload only
// the improved copies to D1V Storage through the verified protocol in
// d1v-upload.mjs, and write a separate private media map. Brand assets that
// the site serves locally (logos, favicon, ICP badge) are never uploaded and
// are omitted from the new map.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectAssets } from "../apps/api/src/content/index.mjs";
import { objectName, stageAssets, verifyAssets } from "./d1v-storage.mjs";
import { assertProject, uploadInventory } from "./d1v-upload.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const publicBase = "https://storage.d1v.ai/public/files";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const validId = (v) =>
  typeof v === "string" &&
  /^[A-Za-z0-9._-]{1,256}$/.test(v) &&
  v !== "." &&
  v !== "..";

export const LOCAL_ONLY = new Set([
  "/favicon.png",
  "/favicon.svg",
  "/img/beian.png",
  "/img/jiangxi-ai-icon-official.png",
  "/img/jiangxi-ai-logo-official.webp",
  "/img/logo-ganke.webp",
  "/img/logo-nc-aicircle.webp",
  "/img/logo-opc.webp",
]);
export const SETTINGS = {
  maxEdge: 1920,
  minSaving: 0.08,
  minSsim: 0.985,
  minPsnr: 40,
  webp: { quality: 82, effort: 6, smartSubsample: true },
  webpLossless: { lossless: true, effort: 6 },
  jpeg: { quality: 82, mozjpeg: true, progressive: true },
  png: { compressionLevel: 9, adaptiveFiltering: true, palette: false },
};
const formats = {
  "image/webp": "webp",
  "image/jpeg": "jpeg",
  "image/png": "png",
};

export async function loadSharp(modulePath) {
  try {
    if (modulePath) return createRequire(import.meta.url)(resolve(modulePath));
    const mod = await import("sharp");
    return mod.default || mod;
  } catch {
    throw Error(
      "sharp is not installed. Run `npm i --no-save sharp` (it is intentionally not a project dependency) or pass --sharp-module <path>."
    );
  }
}

// Luminance PSNR and mean SSIM (8×8 windows, stride 4) on equal-sized 8-bit
// greyscale buffers. Small and dependency-free; good enough as a gate.
export function compareLuma(a, b, width, height) {
  if (a.length !== width * height || b.length !== a.length)
    throw Error("Greyscale buffers must match the stated dimensions");
  let se = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    se += d * d;
  }
  const mse = se / a.length;
  const psnr = mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
  const C1 = (0.01 * 255) ** 2,
    C2 = (0.03 * 255) ** 2;
  const win = Math.min(8, width, height),
    step = Math.max(1, win >> 1);
  let total = 0,
    windows = 0;
  for (let y = 0; y + win <= height; y += step) {
    for (let x = 0; x + win <= width; x += step) {
      let sa = 0,
        sb = 0,
        saa = 0,
        sbb = 0,
        sab = 0;
      for (let j = 0; j < win; j++) {
        let o = (y + j) * width + x;
        for (let i = 0; i < win; i++, o++) {
          const va = a[o],
            vb = b[o];
          sa += va;
          sb += vb;
          saa += va * va;
          sbb += vb * vb;
          sab += va * vb;
        }
      }
      const n = win * win,
        ma = sa / n,
        mb = sb / n;
      const va = saa / n - ma * ma,
        vb = sbb / n - mb * mb,
        cov = sab / n - ma * mb;
      total +=
        ((2 * ma * mb + C1) * (2 * cov + C2)) /
        ((ma * ma + mb * mb + C1) * (va + vb + C2));
      windows++;
    }
  }
  return { psnr, ssim: windows ? total / windows : 1 };
}

const isQr = (path) => /qr/i.test(path);
const round = (n, d = 4) =>
  Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null;

async function grey(sharp, input, width, height) {
  const { data, info } = await sharp(input)
    .rotate()
    .resize(width, height, { fit: "fill" })
    .flatten({ background: "#ffffff" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 1 || info.width !== width || info.height !== height)
    throw Error("Unexpected greyscale decode");
  return data;
}
async function pixels(sharp, input) {
  return sharp(input).rotate().ensureAlpha().raw().toBuffer();
}

// Decide for one source image. Returns { decision, reason, bytes?, ... }.
export async function optimizeImage({ sharp, path, mime, bytes }) {
  const format = formats[mime];
  const base = { originalBytes: bytes.length };
  if (!format) return { ...base, decision: "kept", reason: "unsupported-type" };
  const meta = await sharp(bytes).metadata();
  if (meta.format !== format)
    return { ...base, decision: "kept", reason: "format-mismatch" };
  if ((meta.pages || 1) > 1)
    return { ...base, decision: "kept", reason: "animated" };
  const swap = (meta.orientation || 1) >= 5;
  const w0 = swap ? meta.height : meta.width,
    h0 = swap ? meta.width : meta.height;
  const needsResize = Math.max(w0, h0) > SETTINGS.maxEdge;
  const qr = isQr(path);
  let lossless = format === "png" || qr;
  if (lossless && needsResize)
    return { ...base, decision: "kept", reason: "lossless-would-resize" };
  if (format === "jpeg" && qr)
    return { ...base, decision: "kept", reason: "qr-lossy-format" };
  if (format === "png" && meta.depth && meta.depth !== "uchar")
    return { ...base, decision: "kept", reason: "high-bit-depth" };
  let pipeline = sharp(bytes).rotate();
  if (needsResize)
    pipeline = pipeline.resize({
      width: SETTINGS.maxEdge,
      height: SETTINGS.maxEdge,
      fit: "inside",
      withoutEnlargement: true,
    });
  if (format === "webp")
    pipeline = pipeline.webp(qr ? SETTINGS.webpLossless : SETTINGS.webp);
  else if (format === "jpeg") pipeline = pipeline.jpeg(SETTINGS.jpeg);
  else pipeline = pipeline.png(SETTINGS.png);
  const { data: out, info } = await pipeline.toBuffer({
    resolveWithObject: true,
  });
  const check = await sharp(out).metadata();
  if (check.format !== format)
    return { ...base, decision: "kept", reason: "encoder-format-changed" };
  const result = {
    ...base,
    newBytes: out.length,
    ratio: round(out.length / bytes.length),
    width: info.width,
    height: info.height,
    lossless,
  };
  if (lossless) {
    const [p0, p1] = await Promise.all([
      pixels(sharp, bytes),
      pixels(sharp, out),
    ]);
    if (!p0.equals(p1))
      return { ...result, decision: "kept", reason: "not-lossless" };
    result.ssim = 1;
    result.psnr = null;
  } else {
    const [g0, g1] = await Promise.all([
      grey(sharp, bytes, info.width, info.height),
      grey(sharp, out, info.width, info.height),
    ]);
    const { ssim, psnr } = compareLuma(g0, g1, info.width, info.height);
    result.ssim = round(ssim, 5);
    result.psnr = round(psnr, 2);
    if (!(ssim >= SETTINGS.minSsim || psnr >= SETTINGS.minPsnr))
      return { ...result, decision: "kept", reason: "quality-gate" };
  }
  if (out.length > bytes.length * (1 - SETTINGS.minSaving))
    return { ...result, decision: "kept", reason: "insufficient-saving" };
  return { ...result, decision: "optimized", reason: "accepted", bytes: out };
}

async function writeAtomic(path, value) {
  const temp = path + "." + randomUUID() + ".tmp";
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  await rename(temp, path);
}
async function readJson(path) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024)
      throw Error("Unsafe private JSON file");
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
async function safeDir(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await lstat(dir)).isDirectory())
    throw Error("Private directory must not be a symbolic link");
}

// Optimize every non-local-only asset; write accepted copies and a report.
// `assets` follow collectAssets: { path, sha256, size, mime }.
export async function optimizeMedia({
  assets,
  rootDir,
  outDir,
  reportPath,
  sharp,
}) {
  if (!Array.isArray(assets) || !assets.length)
    throw Error("A curated media inventory is required");
  await safeDir(outDir);
  const bySource = new Map(),
    plan = [],
    report = {
      version: 1,
      settings: SETTINGS,
      paths: {},
    };
  for (const asset of assets) {
    if (LOCAL_ONLY.has(asset.path)) {
      report.paths[asset.path] = {
        originalBytes: asset.size,
        decision: "omitted",
        reason: "local-only",
      };
      continue;
    }
    const bytes = await readFile(join(rootDir, asset.path.slice(1)));
    if (bytes.length !== asset.size || sha(bytes) !== asset.sha256)
      throw Error("Source changed after inventory");
    // Identical bytes yield the same decision (QR paths are lossless-only).
    const key = asset.sha256 + (isQr(asset.path) ? ":qr" : "");
    let outcome = bySource.get(key);
    if (!outcome) {
      outcome = await optimizeImage({
        sharp,
        path: asset.path,
        mime: asset.mime,
        bytes,
      });
      if (outcome.decision === "optimized") {
        const deliverySha = sha(outcome.bytes);
        const object = objectName({ sha256: deliverySha, mime: asset.mime });
        const target = join(outDir, object);
        try {
          await writeFile(target, outcome.bytes, { mode: 0o600, flag: "wx" });
        } catch (error) {
          if (
            error.code !== "EEXIST" ||
            !(await lstat(target)).isFile() ||
            sha(await readFile(target)) !== deliverySha
          )
            throw error;
        }
        outcome.delivery = { sha256: deliverySha, size: outcome.bytes.length };
        outcome.object = object;
      }
      bySource.set(key, outcome);
    }
    const { bytes: _omit, delivery, object, ...row } = outcome;
    report.paths[asset.path] = delivery ? { ...row, delivery } : row;
    plan.push({ ...asset, delivery, object });
  }
  const accepted = plan.filter((p) => p.delivery);
  report.summary = {
    candidates: plan.length,
    accepted: accepted.length,
    kept: plan.length - accepted.length,
    omittedLocalOnly: assets.length - plan.length,
    bytesBefore: plan.reduce((n, p) => n + p.size, 0),
    bytesAfter: plan.reduce((n, p) => n + (p.delivery?.size ?? p.size), 0),
  };
  if (reportPath) {
    await writeAtomic(reportPath, report);
  }
  return { plan, report };
}

function existingEntries(existingMap) {
  const rows = new Map();
  if (!existingMap) return rows;
  if (existingMap.version !== 1 || !Array.isArray(existingMap.assets))
    throw Error("Invalid existing verified media map");
  for (const row of existingMap.assets) {
    if (
      rows.has(row.path) ||
      !validId(row.fileId) ||
      row.url !== publicBase + "/" + encodeURIComponent(row.fileId)
    )
      throw Error("Invalid existing verified media map");
    rows.set(row.path, row);
  }
  return rows;
}

// Upload accepted copies (resumable journal of their own), verify every
// stored object anonymously, and write the optimized media map.
export async function publishOptimized({
  plan,
  existingMap,
  optimizedDir,
  stateDir,
  env,
  projectId,
  confirmed,
  fetchImpl = fetch,
  mapName = "d1v-assets-optimized.json",
}) {
  assertProject(env, projectId, confirmed);
  const previous = existingEntries(existingMap);
  const kept = plan.filter((p) => !p.delivery),
    accepted = plan.filter((p) => p.delivery);
  // Reused objects must come from the earlier verified map, byte-identical.
  for (const p of kept) {
    const row = previous.get(p.path);
    if (
      !row ||
      row.sha256 !== p.sha256 ||
      row.size !== p.size ||
      row.mediaType !== p.mime
    )
      throw Error(
        "Kept image has no matching entry in the verified map; run d1v-upload.mjs first"
      );
  }
  for (const p of accepted)
    if (
      !(p.delivery.size < p.size) ||
      p.object !== objectName({ sha256: p.delivery.sha256, mime: p.mime })
    )
      throw Error("Invalid optimized plan entry");
  await safeDir(stateDir);
  let receipt = { paths: 0, unique: 0, newUploads: 0, bytes: 0 };
  if (accepted.length) {
    const objects = new Map();
    for (const p of accepted)
      objects.set(p.delivery.sha256, {
        sha256: p.delivery.sha256,
        size: p.delivery.size,
        mime: p.mime,
        object: p.object,
      });
    receipt = await uploadInventory({
      inventory: {
        version: 1,
        assets: accepted.map((p) => ({
          path: p.path,
          sha256: p.delivery.sha256,
          size: p.delivery.size,
          mime: p.mime,
          object: p.object,
        })),
        objects: [...objects.values()],
      },
      stageDir: optimizedDir,
      stateDir,
      env,
      projectId,
      confirmed,
      fetchImpl,
      journalName: "d1v-optimize-receipts.json",
      lockName: "d1v-optimize.lock",
      mapName: null,
    });
  }
  const journal = accepted.length
    ? await readJson(join(stateDir, "d1v-optimize-receipts.json"))
    : { objects: [] };
  const stored = new Map();
  for (const row of journal?.objects || [])
    if (row.state === "verified" && validId(row.fileId))
      stored.set(row.sha256, row.fileId);
  if (kept.length)
    await verifyAssets(
      kept.map((p) => ({
        path: p.path,
        sha256: p.sha256,
        size: p.size,
        mime: p.mime,
      })),
      {
        version: 1,
        objects: [...new Map(kept.map((p) => [p.sha256, p])).values()].map(
          (p) => ({ sha256: p.sha256, fileId: previous.get(p.path).fileId })
        ),
      },
      fetchImpl
    );
  const map = {
    version: 1,
    assets: plan.map((p) => {
      if (!p.delivery) {
        const { path, sha256, size, mediaType, fileId, url } = previous.get(
          p.path
        );
        return { path, sha256, size, mediaType, fileId, url };
      }
      const fileId = stored.get(p.delivery.sha256);
      if (!validId(fileId)) throw Error("Optimized object was not verified");
      return {
        path: p.path,
        sha256: p.sha256,
        size: p.size,
        mediaType: p.mime,
        fileId,
        url: publicBase + "/" + encodeURIComponent(fileId),
        delivery: { sha256: p.delivery.sha256, size: p.delivery.size },
      };
    }),
  };
  const mapPath = join(stateDir, mapName);
  const old = await readJson(mapPath);
  if (old && JSON.stringify(old) !== JSON.stringify(map))
    throw Error(
      "A different optimized media map already exists; archive it explicitly"
    );
  if (!old)
    await writeFile(mapPath, JSON.stringify(map, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  return {
    paths: map.assets.length,
    optimized: accepted.length,
    reused: kept.length,
    newUploads: receipt.newUploads,
    bytesBefore: plan.reduce((n, p) => n + p.size, 0),
    bytesAfter: plan.reduce((n, p) => n + (p.delivery?.size ?? p.size), 0),
  };
}

function parseArgs(argv) {
  const opts = { dryRun: false, confirm: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--confirm-public") opts.confirm = true;
    else if (a === "--project-id" && argv[i + 1]) opts.projectId = argv[++i];
    else if (a === "--sharp-module" && argv[i + 1])
      opts.sharpModule = argv[++i];
    else throw Error("usage");
  }
  if (opts.dryRun === opts.confirm || (opts.confirm && !opts.projectId))
    throw Error("usage");
  return opts;
}
const usage =
  "Usage: node scripts/d1v-optimize-media.mjs --project-id <development-project> (--dry-run | --confirm-public) [--sharp-module <path>]";

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const sharp = await loadSharp(opts.sharpModule);
  const dataDir = join(root, ".data"),
    optimizedDir = join(dataDir, "d1v-optimized");
  if (opts.confirm) {
    const envPath = join(root, ".env");
    if (existsSync(envPath)) process.loadEnvFile(envPath);
    assertProject(process.env, opts.projectId, true);
  }
  await safeDir(dataDir);
  // Confirmed runs use the Git-tracked, hash-checked staging inventory.
  const assets = opts.confirm
    ? (await stageAssets(root, join(dataDir, "d1v-upload"))).assets
    : await collectAssets({ rootDir: root });
  const { plan, report } = await optimizeMedia({
    assets,
    rootDir: root,
    outDir: optimizedDir,
    reportPath: join(dataDir, "d1v-optimize-report.json"),
    sharp,
  });
  const s = report.summary;
  console.log(
    `Optimized ${s.accepted}/${s.candidates} images (${s.kept} kept as-is, ${s.omittedLocalOnly} local-only omitted): ${s.bytesBefore} → ${s.bytesAfter} bytes. Report: .data/d1v-optimize-report.json.`
  );
  if (opts.dryRun) {
    console.log("Dry run: no network requests, no map written.");
    return;
  }
  const result = await publishOptimized({
    plan,
    existingMap: await readJson(join(dataDir, "d1v-assets.json")),
    optimizedDir,
    stateDir: dataDir,
    env: process.env,
    projectId: opts.projectId,
    confirmed: true,
  });
  console.log(
    "Verified optimized media: " +
      JSON.stringify(result) +
      ". Private map is .data/d1v-assets-optimized.json. No database writes."
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await main();
  } catch (error) {
    console.error(
      error?.message?.startsWith("sharp is not installed")
        ? error.message
        : "D1V media optimization stopped. Check the project configuration, the existing verified map and private receipts; do not retry unresolved initialization blindly. No database write attempted."
    );
    process.exitCode = 1;
  }
}
