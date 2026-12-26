import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../apps/api/src/db.mjs";
import {
  LOCAL_ONLY_ASSETS,
  collectAssets,
  createContent,
  importContent,
  prepareContent,
} from "../apps/api/src/content/index.mjs";
import { createApp } from "../apps/api/src/app.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(
  await readFile(
    new URL("../apps/api/content/public-pages.json", import.meta.url),
    "utf8"
  )
);
const assets = await collectAssets({ rootDir });
const storage = "https://storage.d1v.ai/public/files/";
const site = "https://community.test";
const mappable = assets.filter((a) => !LOCAL_ONLY_ASSETS.has(a.path));
const idOf = (a) => "obj-" + a.sha256.slice(0, 24);
const entry = (a) => ({
  path: a.path,
  sha256: a.sha256,
  size: a.size,
  mediaType: a.mime,
  fileId: idOf(a),
  url: storage + idOf(a),
});
const mediaMap = () => ({ version: 1, assets: mappable.map(entry) });
const gallery = mappable.find((a) => a.path === "/img/gallery-02-nc1.webp");
const og = mappable.find((a) => a.path === "/img/og-cover.jpg");

async function seeded(t, env = {}, fetchImpl) {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  await importContent({ db, manifest, assets, mediaMap: mediaMap() });
  const calls = [];
  const fetchSpy = async (url, init) => {
    calls.push({ url, init });
    if (!fetchImpl) throw new Error("unexpected network access");
    return fetchImpl(url, init);
  };
  const content = await createContent({ db, env, fetchImpl: fetchSpy });
  return { db, content, calls };
}
const strings = (value, out = []) => {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object")
    Object.values(value).forEach((v) => strings(v, out));
  return out;
};
const page = async (content, slug) => {
  const r = await content.route(
    new Request(site + "/api/public/pages/" + slug)
  );
  assert.equal(r.status, 200);
  return (await r.json()).page;
};

test("media proxy serves a mapped fileId with immutable cache headers and answers 304", async (t) => {
  const bytes = await readFile(
    new URL("../img/gallery-02-nc1.webp", import.meta.url)
  );
  const { content, calls } = await seeded(
    t,
    {},
    async () =>
      new Response(bytes, {
        headers: {
          "Content-Type": "image/webp",
          "Content-Length": String(bytes.length),
          "Content-Disposition": "attachment",
          "Set-Cookie": "upstream=1",
        },
      })
  );
  const url = site + "/api/public/media/" + idOf(gallery);
  const r = await content.route(
    new Request(url, {
      headers: { Cookie: "jx_session=secret", Authorization: "x" },
    })
  );
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "image/webp");
  assert.equal(
    r.headers.get("Cache-Control"),
    "public, max-age=31536000, s-maxage=31536000, immutable"
  );
  assert.equal(r.headers.get("Content-Disposition"), "inline");
  assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(r.headers.get("Cross-Origin-Resource-Policy"), "cross-origin");
  assert.equal(r.headers.get("ETag"), '"' + idOf(gallery) + '"');
  assert.equal(r.headers.get("Set-Cookie"), null);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, storage + idOf(gallery));
  assert.equal(calls[0].init.redirect, "follow");
  assert.equal(calls[0].init.credentials, "omit");
  const sent = new Headers(calls[0].init.headers);
  assert.equal(sent.get("cookie"), null);
  assert.equal(sent.get("authorization"), null);

  const head = await content.route(new Request(url, { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Length"), String(bytes.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);

  const before = calls.length;
  const cached = await content.route(
    new Request(url, {
      headers: { "If-None-Match": '"' + idOf(gallery) + '"' },
    })
  );
  assert.equal(cached.status, 304);
  assert.equal(cached.headers.get("ETag"), '"' + idOf(gallery) + '"');
  assert.match(cached.headers.get("Cache-Control"), /immutable/);
  assert.equal(calls.length, before, "304 is answered without upstream fetch");

  const post = await content.route(new Request(url, { method: "POST" }));
  assert.equal(post.status, 405);
});

test("unknown, local-only or malformed media ids are 404 without any fetch", async (t) => {
  const { db, content, calls } = await seeded(t);
  // An older snapshot may still carry a storage row for a brand asset.
  await db
    .prepare(
      "UPDATE editorial_assets SET storage_file_id=?, public_url=? WHERE local_path=?"
    )
    .run(
      "legacy-brand",
      storage + "legacy-brand",
      "/img/jiangxi-ai-logo-official.webp"
    );
  await db
    .prepare("UPDATE editorial_revision SET revision=? WHERE singleton=1")
    .run("e".repeat(64));
  assert.ok(
    strings(await page(content, "chrome")).includes(
      "/img/jiangxi-ai-logo-official.webp"
    )
  );
  for (const id of [
    "not-in-snapshot",
    "legacy-brand",
    "%E0%A4%A",
    "a%2Fb",
    "x".repeat(300),
  ]) {
    const r = await content.route(
      new Request(site + "/api/public/media/" + id)
    );
    assert.equal(r.status, 404, id);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.equal((await r.json()).error, "not_found");
  }
  assert.equal(calls.length, 0);
});

test("upstream failures (wrong type, oversize, 5xx, network) become 502 no-store", async (t) => {
  const big = 21 * 1024 * 1024;
  const cases = [
    () => new Response("<html>", { headers: { "Content-Type": "text/html" } }),
    () => new Response("x", { headers: { "Content-Type": "image/png" } }),
    () =>
      new Response("x", {
        headers: {
          "Content-Type": "image/webp",
          "Content-Length": String(big),
        },
      }),
    () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (let i = 0; i < 22; i++) c.enqueue(new Uint8Array(1024 * 1024));
            c.close();
          },
        }),
        { headers: { "Content-Type": "image/webp" } }
      ),
    () =>
      new Response("oops", {
        status: 503,
        headers: { "Content-Type": "image/webp" },
      }),
    () => {
      throw new TypeError("network");
    },
  ];
  for (const [i, make] of cases.entries()) {
    const { content } = await seeded(t, {}, async () => make());
    const r = await content.route(
      new Request(site + "/api/public/media/" + idOf(gallery))
    );
    assert.equal(r.status, 502, "case " + i);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.equal((await r.json()).error, "media_upstream_failed");
  }
});

test("createApp passes fetchImpl and keeps media caching headers on /api/public/", async (t) => {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  await importContent({ db, manifest, assets, mediaMap: mediaMap() });
  const png = await readFile(new URL("../img/og-cover.jpg", import.meta.url));
  const handle = await createApp({
    db,
    env: { PUBLIC_ORIGIN: site, AUTH_SECRET: "x".repeat(40) },
    fetchImpl: async (url) =>
      url === storage + idOf(og)
        ? new Response(png, { headers: { "Content-Type": "image/jpeg" } })
        : new Response("no", { status: 404 }),
  });
  const r = await handle(new Request(site + "/api/public/media/" + idOf(og)));
  assert.equal(r.status, 200);
  assert.match(r.headers.get("Cache-Control"), /^public, .*immutable$/);
  assert.equal(r.headers.get("Vary"), null);
});

test("MEDIA_DELIVERY=proxy rewrites relative and absolute references; default keeps storage URLs", async (t) => {
  const plain = await seeded(t);
  const home = strings(await page(plain.content, "home"));
  assert.ok(home.includes(storage + idOf(gallery)));
  assert.ok(home.includes(storage + idOf(og)));
  assert.ok(!home.some((s) => s.includes("/api/public/media/")));

  const proxy = await seeded(t, {
    MEDIA_DELIVERY: "proxy",
    PUBLIC_ORIGIN: site + "/",
  });
  const proxied = strings(await page(proxy.content, "home"));
  assert.ok(proxied.includes("/api/public/media/" + idOf(gallery)));
  assert.ok(proxied.includes(site + "/api/public/media/" + idOf(og)));
  assert.ok(!proxied.some((s) => s.startsWith(storage)));
  // Brand marks always render their repository path (absolute refs unchanged).
  assert.ok(
    proxied.includes("https://jiangxiai.top/img/jiangxi-ai-icon-official.png")
  );
  assert.ok(
    strings(await page(proxy.content, "chrome")).includes(
      "/img/jiangxi-ai-logo-official.webp"
    )
  );
  const list = await proxy.content.route(
    new Request(site + "/api/public/assets")
  );
  const listed = (await list.json()).assets;
  assert.equal(
    listed.find((a) => a.path === gallery.path).url,
    "/api/public/media/" + idOf(gallery)
  );
  assert.equal(
    listed.find((a) => a.path === "/favicon.svg").url,
    "/favicon.svg"
  );
  assert.ok(listed.every((a) => !Object.hasOwn(a, "fileId")));

  const noOrigin = await seeded(t, { MEDIA_DELIVERY: "proxy" });
  const fallback = strings(await page(noOrigin.content, "home"));
  assert.ok(fallback.includes("/api/public/media/" + idOf(gallery)));
  assert.ok(
    fallback.includes(storage + idOf(og)),
    "absolute ref stays on storage"
  );
});

test("local-only brand assets are excluded from completeness and rejected inside a map", async (t) => {
  assert.equal(LOCAL_ONLY_ASSETS.size, 8);
  assert.equal(mappable.length, assets.length - 8);
  const ok = prepareContent({ manifest, assets, mediaMap: mediaMap() });
  assert.equal(ok.counts.remoteAssets, mappable.length);
  assert.equal(ok.counts.localAssets, 8);
  for (const path of LOCAL_ONLY_ASSETS) {
    const a = assets.find((x) => x.path === path);
    assert.ok(a, path + " is in the inventory");
    const withBrand = mediaMap();
    withBrand.assets[0] = entry(a);
    assert.throws(
      () => prepareContent({ manifest, assets, mediaMap: withBrand }),
      /Local-only brand asset/
    );
  }
  const partial = mediaMap();
  partial.assets.pop();
  assert.throws(() => prepareContent({ manifest, assets, mediaMap: partial }));

  // REQUIRE_D1V_STORAGE still fails closed when a non-brand asset is unmapped.
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  await importContent({ db, manifest, assets, mediaMap: mediaMap() });
  const strict = await createContent({ db, env: { REQUIRE_D1V_STORAGE: "1" } });
  assert.equal(
    (await strict.route(new Request(site + "/api/public/pages/home"))).status,
    200
  );
  await db
    .prepare(
      "UPDATE editorial_assets SET storage_file_id=NULL, public_url=NULL WHERE local_path=?"
    )
    .run(gallery.path);
  await db
    .prepare("UPDATE editorial_revision SET revision=? WHERE singleton=1")
    .run("f".repeat(64));
  assert.equal(
    (await strict.route(new Request(site + "/api/public/pages/home"))).status,
    503
  );
});

test("optional delivery copy is validated and identity checks key on stored bytes", () => {
  const map = mediaMap();
  const big = map.assets.reduce((a, b) => (b.size > a.size ? b : a));
  const sha = "a".repeat(64);
  big.delivery = { sha256: sha, size: big.size - 1 };
  const ok = prepareContent({ manifest, assets, mediaMap: map });
  const row = ok.media.find((m) => m.path === big.path);
  assert.equal(row.sha256, big.sha256, "row keeps the source digest");
  assert.equal(row.size, big.size);
  assert.equal(row.fileId, big.fileId);
  assert.ok(!Object.hasOwn(row, "delivery"));

  const bad = [
    { sha256: sha },
    { sha256: "A".repeat(64), size: 10 },
    { sha256: big.sha256, size: 10 },
    { sha256: sha, size: big.size },
    { sha256: sha, size: 0 },
    { sha256: sha, size: 1.5 },
    { sha256: sha, size: 10, url: "https://evil.invalid" },
    [sha, 10],
    null,
    "copy",
  ];
  for (const delivery of bad) {
    const m = mediaMap();
    m.assets.find((a) => a.path === big.path).delivery = delivery;
    assert.throws(
      () => prepareContent({ manifest, assets, mediaMap: m }),
      undefined,
      JSON.stringify(delivery)
    );
  }

  // A fileId names one stored object: another path whose source equals the
  // delivery bytes may share it; a different source without delivery may not.
  const other = map.assets.find((a) => a.path !== big.path);
  const share = structuredClone(map);
  const target = share.assets.find((a) => a.path === other.path);
  target.delivery = { sha256: sha, size: Math.min(other.size - 1, 10) };
  target.fileId = big.fileId;
  target.url = big.url;
  assert.doesNotThrow(() =>
    prepareContent({ manifest, assets, mediaMap: share })
  );
  delete target.delivery;
  assert.throws(() => prepareContent({ manifest, assets, mediaMap: share }));
  const urlOnly = structuredClone(map);
  const u = urlOnly.assets.find((a) => a.path === other.path);
  u.url = big.url;
  assert.throws(
    () => prepareContent({ manifest, assets, mediaMap: urlOnly }),
    /different bytes/
  );
});
