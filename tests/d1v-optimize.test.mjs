import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compareLuma,
  optimizeMedia,
  publishOptimized,
} from "../scripts/d1v-optimize-media.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");

// A tiny stand-in for sharp's chain API. Synthetic "images" are JSON headers
// plus padding; encoders shrink the padding by `gain` and lossy ones shift
// pixel values by `loss`, so tests control size and quality precisely.
function fakeImage(props, pad) {
  return Buffer.concat([
    Buffer.from("FAKEIMG" + JSON.stringify(props) + "\n"),
    Buffer.alloc(pad, 46),
  ]);
}
function parse(buf) {
  const text = buf.toString("latin1");
  const nl = text.indexOf("\n");
  assert.ok(text.startsWith("FAKEIMG") && nl > 0, "fake image expected");
  return { props: JSON.parse(text.slice(7, nl)), pad: buf.length - nl - 1 };
}
function fakeSharp(input) {
  const { props, pad } = parse(input);
  const ops = { resize: null, raw: false, grey: false, out: null };
  const chain = {
    metadata: async () => ({
      format: props.f,
      width: props.w,
      height: props.h,
      pages: 1,
      depth: "uchar",
      orientation: 1,
    }),
    rotate: () => chain,
    flatten: () => chain,
    ensureAlpha: () => chain,
    greyscale: () => ((ops.grey = true), chain),
    raw: () => ((ops.raw = true), chain),
    resize: (a, b, c) => ((ops.resize = [a, b, c]), chain),
    webp: (o) => ((ops.out = ["webp", o]), chain),
    jpeg: (o) => ((ops.out = ["jpeg", o]), chain),
    png: (o) => ((ops.out = ["png", o]), chain),
    async toBuffer(opt) {
      let { w, h } = props;
      if (ops.resize && typeof ops.resize[0] === "number") [w, h] = ops.resize;
      else if (ops.resize) {
        const s = Math.min(1, ops.resize[0].width / Math.max(w, h));
        [w, h] = [Math.round(w * s), Math.round(h * s)];
      }
      let data, channels;
      if (ops.raw) {
        channels = ops.grey ? 1 : 4;
        data = Buffer.alloc(w * h * channels);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            for (let c = 0; c < channels; c++)
              data[(y * w + x) * channels + c] =
                c === 3 ? 255 : ((x * 31 + y * 17) % 200) + props.shift;
      } else {
        const [f, o] = ops.out;
        const lossless = f === "png" || o.lossless;
        if (f === "jpeg") assert.equal(o.mozjpeg, true);
        const next = {
          ...props,
          f,
          w,
          h,
          shift: lossless ? props.shift : props.shift + props.loss,
        };
        data = fakeImage(
          next,
          Math.floor(pad * (lossless ? props.lgain : props.gain))
        );
      }
      return opt?.resolveWithObject
        ? { data, info: { width: w, height: h, channels } }
        : data;
    },
  };
  return chain;
}

const photo = (f, gain, loss, pad = 4000) =>
  fakeImage({ f, w: 40, h: 30, shift: 0, gain, loss, lgain: 1 }, pad);
const fixtures = {
  "/favicon.png": photo("png", 0.5, 0),
  "/img/logo-opc.webp": photo("webp", 0.5, 0),
  "/img/a.webp": photo("webp", 0.5, 2),
  "/img/a-alias.webp": photo("webp", 0.5, 2),
  "/img/b.jpg": photo("jpeg", 0.6, 1),
  "/img/blurry.webp": photo("webp", 0.5, 45),
  "/img/tiny-gain.webp": photo("webp", 0.97, 0),
  "/img/coffee-qr.jpg": photo("jpeg", 0.5, 0),
  "/img/big.webp": fakeImage(
    { f: "webp", w: 4000, h: 2000, shift: 0, gain: 0.5, loss: 0, lgain: 1 },
    3000
  ),
};
fixtures["/img/wechat-qr.webp"] = fakeImage(
  { f: "webp", w: 20, h: 20, shift: 0, gain: 0.5, loss: 9, lgain: 0.5 },
  4000
);
const mimeOf = (p) =>
  p.endsWith(".png")
    ? "image/png"
    : p.endsWith(".jpg")
      ? "image/jpeg"
      : "image/webp";

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "jx-optimize-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "src", "img"), { recursive: true });
  const assets = [];
  for (const [path, bytes] of Object.entries(fixtures)) {
    await writeFile(join(dir, "src", path.slice(1)), bytes);
    assets.push({
      path,
      sha256: sha(bytes),
      size: bytes.length,
      mime: mimeOf(path),
    });
  }
  // a-alias is byte-identical to a
  return { dir, assets };
}

test("luma PSNR/SSIM: identical is perfect, a large shift fails the gate", () => {
  const w = 32,
    h = 24,
    a = Buffer.alloc(w * h),
    b = Buffer.alloc(w * h);
  for (let i = 0; i < a.length; i++) a[i] = b[i] = (i * 13) % 251;
  assert.deepEqual(compareLuma(a, b, w, h), { psnr: Infinity, ssim: 1 });
  for (let i = 0; i < b.length; i++) b[i] = Math.min(255, a[i] + 2);
  const small = compareLuma(a, b, w, h);
  assert.ok(small.psnr > 40 && small.ssim > 0.985);
  for (let i = 0; i < b.length; i++) b[i] = 255 - a[i];
  const big = compareLuma(a, b, w, h);
  assert.ok(big.psnr < 20 && big.ssim < 0.5);
  assert.throws(() => compareLuma(a, b.subarray(1), w, h));
});

test("optimizeMedia omits local-only assets, keeps QR lossless, gates size and quality, writes private copies", async (t) => {
  const { dir, assets } = await setup(t);
  const outDir = join(dir, "out"),
    reportPath = join(dir, "report.json");
  const { plan, report } = await optimizeMedia({
    assets,
    rootDir: join(dir, "src"),
    outDir,
    reportPath,
    sharp: fakeSharp,
  });
  const by = Object.fromEntries(plan.map((p) => [p.path, p]));
  assert.equal(by["/favicon.png"], undefined);
  assert.equal(by["/img/logo-opc.webp"], undefined);
  assert.equal(report.paths["/img/logo-opc.webp"].decision, "omitted");
  assert.ok(by["/img/a.webp"].delivery);
  assert.deepEqual(
    by["/img/a-alias.webp"].delivery,
    by["/img/a.webp"].delivery
  );
  assert.ok(by["/img/b.jpg"].delivery);
  assert.equal(report.paths["/img/blurry.webp"].reason, "quality-gate");
  assert.equal(
    report.paths["/img/tiny-gain.webp"].reason,
    "insufficient-saving"
  );
  assert.equal(report.paths["/img/coffee-qr.jpg"].reason, "qr-lossy-format");
  const qr = report.paths["/img/wechat-qr.webp"];
  assert.equal(qr.decision, "optimized");
  assert.equal(qr.lossless, true);
  const big = report.paths["/img/big.webp"];
  assert.equal(big.decision, "optimized");
  assert.deepEqual([big.width, big.height], [1920, 960]);
  for (const p of plan.filter((x) => x.delivery)) {
    assert.ok(p.delivery.size < p.size * 0.92);
    const file = join(outDir, p.object);
    assert.equal(sha(await readFile(file)), p.delivery.sha256);
    assert.equal(
      p.object,
      p.delivery.sha256 + "." + (p.mime === "image/jpeg" ? "jpg" : "webp")
    );
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  assert.equal((await stat(outDir)).mode & 0o777, 0o700);
  const saved = JSON.parse(await readFile(reportPath, "utf8"));
  assert.equal(saved.summary.candidates, plan.length);
  assert.equal(saved.summary.omittedLocalOnly, 2);
  assert.ok(saved.summary.bytesAfter < saved.summary.bytesBefore);
  // Re-running is idempotent (same deterministic output files).
  await optimizeMedia({
    assets,
    rootDir: join(dir, "src"),
    outDir,
    sharp: fakeSharp,
  });
});

const env = {
  D1V_PROJECT_ID: "synthetic-dev",
  STORAGE_BASE_URL: "https://storage.d1v.ai",
  STORAGE_API_KEY: "SYNTHETIC-ONLY",
};
function provider(sources) {
  const stored = new Map(sources),
    calls = [];
  let n = 0;
  const pending = new Map();
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    calls.push((init.method || "GET") + " " + u.origin + u.pathname);
    if (url === "https://storage.d1v.ai/api/files/upload/init") {
      assert.equal(init.headers.Authorization, "Bearer SYNTHETIC-ONLY");
      const body = JSON.parse(init.body);
      const id = "opt-" + ++n;
      pending.set(id, body);
      return Response.json({
        data: {
          fileId: id,
          sessionId: "s-" + id,
          uploadUrl:
            "https://fixture.r2.cloudflarestorage.com/" +
            id +
            "?X-Amz-Signature=x",
        },
      });
    }
    if (u.hostname === "fixture.r2.cloudflarestorage.com") {
      assert.equal(init.method, "PUT");
      assert.equal(init.headers.Authorization, undefined);
      const id = u.pathname.slice(1);
      stored.set(id, {
        bytes: Buffer.from(init.body),
        mime: pending.get(id).mimeType,
      });
      return new Response(null, { status: 200 });
    }
    if (url === "https://storage.d1v.ai/api/files/upload/complete") {
      const id = JSON.parse(init.body).sessionId.slice(2);
      return Response.json({ data: { file: { id, visibility: "public" } } });
    }
    if (u.pathname.startsWith("/public/files/")) {
      assert.equal(init.headers?.Authorization, undefined);
      const obj = stored.get(decodeURIComponent(u.pathname.slice(14)));
      return obj
        ? new Response(obj.bytes, { headers: { "Content-Type": obj.mime } })
        : new Response(null, { status: 404 });
    }
    assert.fail("Unexpected destination " + url);
  };
  return { fetchImpl, calls };
}

test("publishOptimized uploads only accepted copies, reuses verified IDs, writes the delivery map, resumes, and refuses a different map", async (t) => {
  const { dir, assets } = await setup(t);
  const outDir = join(dir, "out"),
    stateDir = join(dir, "state");
  const { plan } = await optimizeMedia({
    assets,
    rootDir: join(dir, "src"),
    outDir,
    sharp: fakeSharp,
  });
  const existingMap = {
    version: 1,
    assets: assets.map((a, i) => ({
      path: a.path,
      sha256: a.sha256,
      size: a.size,
      mediaType: a.mime,
      fileId: "orig-" + i,
      url: "https://storage.d1v.ai/public/files/orig-" + i,
    })),
  };
  const sources = assets.map((a, i) => [
    "orig-" + i,
    { bytes: fixtures[a.path], mime: a.mime },
  ]);
  const args = {
    plan,
    existingMap,
    optimizedDir: outDir,
    stateDir,
    env,
    projectId: "synthetic-dev",
    confirmed: true,
  };
  const net = provider(sources);
  await assert.rejects(() =>
    publishOptimized({ ...args, projectId: "other", fetchImpl: net.fetchImpl })
  );
  assert.equal(net.calls.length, 0);

  const result = await publishOptimized({ ...args, fetchImpl: net.fetchImpl });
  const accepted = plan.filter((p) => p.delivery);
  const unique = new Set(accepted.map((p) => p.delivery.sha256)).size;
  assert.equal(result.optimized, accepted.length);
  assert.equal(result.newUploads, unique);
  assert.equal(
    net.calls.filter((c) => c.endsWith("/upload/init")).length,
    unique
  );
  assert.ok(result.bytesAfter < result.bytesBefore);
  const map = JSON.parse(
    await readFile(join(stateDir, "d1v-assets-optimized.json"), "utf8")
  );
  assert.equal(
    (await stat(join(stateDir, "d1v-assets-optimized.json"))).mode & 0o777,
    0o600
  );
  assert.equal(map.assets.length, plan.length);
  assert.ok(
    !map.assets.some(
      (a) => a.path === "/favicon.png" || a.path.includes("logo")
    )
  );
  for (const row of map.assets) {
    const src = assets.find((a) => a.path === row.path);
    assert.equal(row.sha256, src.sha256);
    assert.equal(row.size, src.size);
    assert.equal(row.mediaType, src.mime);
    assert.equal(row.url, "https://storage.d1v.ai/public/files/" + row.fileId);
    const p = plan.find((x) => x.path === row.path);
    if (p.delivery) {
      assert.match(row.fileId, /^opt-/);
      assert.deepEqual(row.delivery, p.delivery);
      assert.ok(row.delivery.size < row.size);
    } else {
      assert.equal(row.delivery, undefined);
      assert.equal(
        row.fileId,
        existingMap.assets.find((a) => a.path === row.path).fileId
      );
    }
  }
  // Resume: no new init or PUT, same map accepted.
  const before = net.calls.length;
  const again = await publishOptimized({ ...args, fetchImpl: net.fetchImpl });
  assert.equal(again.newUploads, 0);
  assert.ok(
    !net.calls
      .slice(before)
      .some((c) => c.startsWith("PUT") || c.endsWith("/init"))
  );
  // A different existing optimized map is never overwritten.
  await writeFile(
    join(stateDir, "d1v-assets-optimized.json"),
    '{"version":1,"assets":[]}\n'
  );
  await assert.rejects(
    () => publishOptimized({ ...args, fetchImpl: net.fetchImpl }),
    /archive/
  );
});

test("publishOptimized refuses to reuse a kept image missing from the verified map", async (t) => {
  const { dir, assets } = await setup(t);
  const { plan } = await optimizeMedia({
    assets,
    rootDir: join(dir, "src"),
    outDir: join(dir, "out"),
    sharp: fakeSharp,
  });
  const net = provider([]);
  await assert.rejects(
    () =>
      publishOptimized({
        plan,
        existingMap: { version: 1, assets: [] },
        optimizedDir: join(dir, "out"),
        stateDir: join(dir, "state"),
        env,
        projectId: "synthetic-dev",
        confirmed: true,
        fetchImpl: net.fetchImpl,
      }),
    /verified map/
  );
  assert.equal(net.calls.length, 0);
});
