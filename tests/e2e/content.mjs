import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { request } from "playwright";
import {
  LOCAL_ONLY_ASSETS,
  collectAssets,
  importContent,
  createContent,
} from "../../apps/api/src/content/index.mjs";
import { pages } from "./routes.mjs";

const entries = (page) => page.sections.flatMap((s) => s.entries);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const contentURL = (slug) => "/api/public/pages/" + encodeURIComponent(slug);
const nameFromRoute = (route) => (route === "/" ? "home" : route.slice(1));
const compact = (text) => text.replace(/\s+/g, "");
const plain = (html) =>
  (html.match(/<main\b[^>]*>[\s\S]*?<\/main>/i)?.[0] || "").replace(
    /<[^>]*>/g,
    ""
  );

function semanticUnits(page) {
  const out = [];
  for (const section of page.sections) {
    const map = new Map(section.entries.map((e) => [e.key, e.node]));
    function read(node, branch = []) {
      if (typeof node === "string") return node;
      if (!node) return "";
      if (node.ref) {
        assert.ok(!branch.includes(node.ref), "Cycle in content references");
        return read(map.get(node.ref), [...branch, node.ref]);
      }
      // Interactive widget records are separately checked against API list and
      // initial SSR counts rather than assuming every photo is displayed at once.
      if (node.widget) return "";
      const text = (node.children || []).map((c) => read(c, branch)).join("");
      if (
        /^(h[1-5]|p|li|summary|dt|dd|time|figcaption)$/.test(node.tag || "") &&
        compact(text).length >= 3
      )
        out.push(text);
      return text;
    }
    read(map.get("root"), ["root"]);
  }
  return out;
}
function entities(s) {
  const symbols = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (raw, x) =>
    x.startsWith("#x")
      ? String.fromCodePoint(parseInt(x.slice(2), 16))
      : x.startsWith("#")
        ? String.fromCodePoint(Number(x.slice(1)))
        : symbols[x] || raw
  );
}

async function pageResponse(content, url, origin = "https://fixture.test") {
  return content.route(
    new Request(origin + url, { headers: { Accept: "application/json" } })
  );
}

export async function seedFixtureContent(
  db,
  root,
  env,
  { alreadyBootstrapped = false } = {}
) {
  const manifest = JSON.parse(
    await readFile(
      path.join(root, "apps/api/content/public-pages.json"),
      "utf8"
    )
  );
  const assets = await collectAssets({ rootDir: root });
  const content = await createContent({ db, env });
  const blank = await pageResponse(content, contentURL("home"));
  assert.equal(
    blank.status,
    alreadyBootstrapped ? 200 : 503,
    "Content bootstrap state"
  );
  const seeded = await importContent({ db, manifest, assets });
  if (alreadyBootstrapped)
    assert.equal(
      seeded.changed,
      false,
      "Admin built-in import matches frozen source manifest/assets"
    );
  // Compare fully assembled API documents, including all independently stored
  // categories/entries, before and after running the same import again.
  const a = await snapshots(content, manifest);
  await importContent({ db, manifest, assets });
  const b = await snapshots(content, manifest);
  assert.deepEqual(b, a, "An identical import must be idempotent");
  const forced = await createContent({
    db,
    env: { ...env, REQUIRE_D1V_STORAGE: "1" },
  });
  const cannotUseLocal = await pageResponse(forced, contentURL("home"));
  assert.equal(
    cannotUseLocal.status,
    503,
    "Production media mode must not fall back to local files"
  );
  // Synthetic immutable HTTPS map, not an actual provider or signed links.
  // Brand assets (logos, favicons, filing badge) always stay local.
  const mediaMap = {
    version: 1,
    assets: assets
      .filter((a) => !LOCAL_ONLY_ASSETS.has(a.path))
      .map((a) => ({
        path: a.path,
        sha256: a.sha256,
        size: a.size,
        mediaType: a.mime,
        fileId: "fixture-" + a.sha256,
        url: "https://cdn.example.test/jx/" + a.sha256,
      })),
  };
  for (const problem of [
    "partial",
    "checksum",
    "signed",
    "identity-conflict",
  ]) {
    const invalid = structuredClone(mediaMap);
    if (problem === "partial") invalid.assets.pop();
    if (problem === "checksum") invalid.assets[0].sha256 = "0".repeat(64);
    if (problem === "signed") invalid.assets[0].url += "?signature=test";
    if (problem === "identity-conflict") {
      const different = invalid.assets.find(
        (a) => a.sha256 !== invalid.assets[0].sha256
      );
      different.fileId = invalid.assets[0].fileId;
    }
    await assert.rejects(
      () =>
        importContent({
          db,
          manifest,
          assets,
          mediaMap: invalid,
          replace: true,
        }),
      problem + " map must fail before changing the local DB"
    );
  }
  for (const invalidKind of ["unknown-rich-tag", "dangling-ref"]) {
    const invalid = structuredClone(manifest);
    const root = invalid.pages.find((p) => p.slug === "home").sections[0]
      .entries[0].node;
    if (invalidKind === "unknown-rich-tag") root.tag = "unsupported-element";
    else root.children.push({ ref: "nonexistent-editorial-entry" });
    await assert.rejects(
      () => importContent({ db, manifest: invalid, assets, replace: true }),
      invalidKind
    );
  }
  assert.deepEqual(await snapshots(content, manifest), a);
  const urls = new Map(mediaMap.assets.map((e) => [e.path, e.url]));
  try {
    const first = await importContent({
      db,
      manifest,
      assets,
      mediaMap,
      replace: true,
    });
    const second = await importContent({ db, manifest, assets, mediaMap });
    assert.ok(first.changed);
    assert.equal(second.changed, false);
    const mapped = await snapshots(forced, manifest);
    const home = mapped.find((p) => p.slug === "home");
    for (const picture of entries(home).filter(
      (e) => e.kind === "gallery-photo"
    )) {
      assert.ok(
        [...urls.values()].includes(picture.src),
        "Gallery renders remote stable URL"
      );
    }
    const remote = await pageResponse(forced, "/api/public/assets");
    assert.equal(remote.status, 200);
    const inventory = (await remote.json()).assets;
    for (const asset of inventory) {
      assert.equal(asset.url, urls.get(asset.path) ?? asset.path);
      assert.ok(!Object.hasOwn(asset, "fileId"));
    }
    function visit(v) {
      if (typeof v === "string") {
        const local = v.startsWith("https://jiangxiai.top")
          ? v.slice("https://jiangxiai.top".length)
          : v;
        assert.ok(
          !urls.has(local),
          "All actual media refs, including metadata, must be mapped: " + local
        );
      } else if (Array.isArray(v)) for (const child of v) visit(child);
      else if (v && typeof v === "object")
        for (const child of Object.values(v)) visit(child);
    }
    visit(mapped);
  } finally {
    await importContent({ db, manifest, assets, replace: true });
  }
  assert.equal(
    (await pageResponse(forced, contentURL("home"))).status,
    503,
    "Remote-only reader treats local replacement as unavailable"
  );
  console.log(
    "PASS content seed: 17 pages incl shared chrome, " +
      manifest.pages.reduce((n, p) => n + p.sections.length, 0) +
      " sections; duplicate import identical; empty DB and required remote storage fail closed; synthetic 41-asset map (8 local brand assets) validated recursively, incomplete/wrong hash/signed map rejected"
  );
  return { manifest, assets };
}

async function snapshots(content, manifest) {
  const output = [];
  for (const p of manifest.pages) {
    const r = await pageResponse(content, contentURL(p.slug));
    assert.equal(r.status, 200, p.slug + " materializes from the database");
    const { page } = await r.json();
    assert.equal(page.slug, p.slug);
    assert.equal(page.sections.length, p.sections.length);
    for (const [i, s] of p.sections.entries()) {
      const actual = page.sections[i];
      assert.equal(actual.key, s.key);
      assert.deepEqual(
        actual.entries.map((e) => [e.key, e.kind]),
        s.entries.map((e) => [e.key, e.kind])
      );
    }
    output.push(page);
  }
  return output;
}

export async function contentHTTP(base, db, fixture, root) {
  const client = await request.newContext({ baseURL: base, maxRedirects: 0 });
  const { manifest, assets } = fixture;
  const get = async (slug) => {
    const r = await client.get(contentURL(slug));
    assert.equal(r.status(), 200, slug);
    return (await r.json()).page;
  };
  try {
    const r = await client.get("/api/public/pages");
    assert.equal(r.status(), 200);
    assert.equal((await r.json()).pages.length, 17);
    let renderedUnits = 0;
    for (const [route, heading] of pages.filter((a) => a[0] !== "/404")) {
      const p = await get(nameFromRoute(route));
      const doc = await client.get(route);
      assert.equal(doc.status(), 200, route);
      const html = await doc.text(),
        visible = compact(entities(plain(html)));
      assert.ok(
        visible.includes(compact(heading)),
        "SSR visible markup missing: " + route
      );
      const units = semanticUnits(p);
      assert.ok(
        !html.includes("\0"),
        route + " SSR response contains NUL bytes"
      );
      for (const unit of units) {
        assert.ok(
          visible.includes(compact(unit)),
          route + " lost rendered content: " + unit.slice(0, 110)
        );
      }
      renderedUnits += units.length;
      if (route === "/")
        assert.equal(
          (html.match(/class="g-item"/g) || []).length,
          9,
          "Gallery initial SSR pagination"
        );
      if (route === "/events")
        assert.equal(
          (html.match(/class="news-item(?: featured)?"/g) || []).length,
          38,
          "News initial SSR records"
        );
      assert.equal(p.slug, nameFromRoute(route));
    }
    const news = entries(await get("events")).filter(
      (e) => e.kind === "news-record"
    );
    assert.equal(news.length, 38);
    assert.equal(news.filter((e) => e.type === "wechat").length, 20);
    assert.equal(news.filter((e) => e.type === "media").length, 18);
    // 37 unique complete source records; an original HTML-only placeholder is
    // represented separately with its source gap, rather than invented content.
    assert.equal(news.filter((e) => e.title && e.date && e.source).length, 37);
    assert.equal(new Set(news.map((e) => e.id)).size, 38);
    const photos = entries(await get("home")).filter(
      (e) => e.kind === "gallery-photo"
    );
    assert.equal(photos.length, 25);
    assert.deepEqual(
      Object.fromEntries(
        ["city", "ganke", "enterprise", "campus", "ecosystem"].map((c) => [
          c,
          photos.filter((e) => e.category === c).length,
        ])
      ),
      { city: 6, ganke: 3, enterprise: 4, campus: 8, ecosystem: 4 }
    );
    const media = await client.get("/api/public/assets");
    assert.equal(media.status(), 200);
    const { assets: published } = await media.json();
    assert.equal(published.length, 49);
    for (const a of published) {
      assert.deepEqual(
        Object.keys(a).sort(),
        ["mime", "path", "sha256", "size", "url"].sort(),
        "Only public media metadata"
      );
      const original = await readFile(
        path.join(root, a.path.replace(/^\//, ""))
      );
      assert.equal(hash(original), a.sha256);
      assert.equal(original.length, a.size);
      const u = new URL(a.url, base);
      assert.equal(
        u.origin,
        base,
        "Local fixture cannot contact remote storage"
      );
      const readback = await client.get(u.href);
      assert.equal(readback.status(), 200, a.path);
      assert.equal(
        hash(await readback.body()),
        a.sha256,
        "Readback bytes of " + a.path
      );
      assert.ok(readback.headers()["content-type"]?.startsWith(a.mime));
    }
    const membersBefore = await db
      .prepare("SELECT * FROM private_member_profiles ORDER BY user_id")
      .all();
    assert.ok(
      membersBefore.length > 0,
      "Fixture must have a completed synthetic member before content replacement"
    );
    // Verify not merely presence of import JSON but actual runtime DB-driven
    // pages. Change structured title AND visible H1; neither should require
    // rebuilding the client/server bundle. Restore only this ephemeral DB.
    const changed = structuredClone(manifest);
    const home = changed.pages.find((p) => p.slug === "home");
    const token = "QA-CONTENT-DB-LIVE-MARKER";
    home.title = token;
    let changedHeading = false;
    function visit(node) {
      if (!node || typeof node !== "object" || changedHeading) return;
      if (node.tag === "h1") {
        node.children = [token];
        changedHeading = true;
        return;
      }
      for (const child of node.children || []) visit(child);
    }
    for (const e of entries(home)) visit(e.node);
    assert.ok(changedHeading);
    await assert.rejects(
      () => importContent({ db, manifest: changed, assets }),
      "Changed source requires explicit replace"
    );
    try {
      await importContent({ db, manifest: changed, assets, replace: true });
      const live = await get("home");
      assert.equal(live.title, token);
      const html = await (await client.get("/")).text();
      assert.match(html, new RegExp("<title>" + token + "</title>"));
      assert.ok(
        plain(html).includes(token),
        "Actual server document uses current DB"
      );
    } finally {
      await importContent({ db, manifest, assets, replace: true });
    }
    const membersAfter = await db
      .prepare("SELECT * FROM private_member_profiles ORDER BY user_id")
      .all();
    assert.deepEqual(
      membersAfter,
      membersBefore,
      "Editorial replacement must not modify membership data"
    );
    assert.notEqual((await get("home")).title, token);
    assert.equal((await client.get(contentURL("missing-page"))).status(), 404);
    console.log(
      "PASS content HTTP: " +
        renderedUnits +
        " visible semantic units rendered from DB, page/detail SSR + same public API, filters 38/20/18, 25 public source photos, 49 asset SHA/size and local HTTP readbacks, guarded DB replacement visible without rebuild"
    );
  } finally {
    await client.dispose();
  }
}
