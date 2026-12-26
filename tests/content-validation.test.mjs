import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validateManifest } from "../apps/api/src/content/validate.mjs";
import { openDatabase } from "../apps/api/src/db.mjs";
import {
  LOCAL_ONLY_ASSETS,
  createContent,
  collectAssets,
  importContent,
} from "../apps/api/src/content/index.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(
  await readFile(
    new URL("../apps/api/content/public-pages.json", import.meta.url),
    "utf8"
  )
);
const assets = await collectAssets({ rootDir });
const firstBlock = (m) =>
  m.pages[0].sections[0].entries.find((e) => e.key === "root");

test("seed accepts all source entries; rejects executable/untrusted render tree and cyclic section references", () => {
  validateManifest(manifest);
  const poison = (fn) => {
    const m = structuredClone(manifest);
    fn(m);
    assert.throws(() => validateManifest(m));
  };
  poison((m) => {
    firstBlock(m).node = { tag: "script", attrs: {}, children: ["invalid"] };
  });
  poison((m) => {
    firstBlock(m).node = {
      tag: "a",
      attrs: { href: "javascript:invalid" },
      children: ["invalid"],
    };
  });
  poison((m) => {
    firstBlock(m).node = {
      tag: "h2",
      attrs: { onClick: "invalid" },
      children: ["invalid"],
    };
  });
  poison((m) => {
    firstBlock(m).node = { ref: "root" };
  });
  poison((m) => {
    firstBlock(m).node = {
      tag: "img",
      attrs: { src: "https://outside.invalid/not-registered.png" },
      children: [],
    };
  });
  poison((m) => {
    firstBlock(m).node = {
      tag: "a",
      attrs: { href: "/p/..//outside.invalid" },
      children: ["unsafe"],
    };
  });
  poison((m) => {
    m.pages.find((p) => p.slug === "chrome").nav.favicon =
      "https://outside.invalid/icon.png";
  });
  poison((m) => {
    m.pages.find((p) => p.slug === "home").sections = [];
  });
  poison((m) => {
    const p = m.pages.find((x) => x.slug === "home");
    p.meta.push({
      property: "og:image",
      content: "https://outside.invalid/image.png",
    });
  });

  poison((m) => {
    firstBlock(m).node = { widget: "arbitrary-code" };
  });
  poison((m) => {
    const e = m.pages
      .flatMap((p) => p.sections.flatMap((s) => s.entries))
      .find((e) => e.kind === "news-record" && !e.url);
    delete e.sourceStatus;
  });
});

test("same-byte asset dedup is allowed, a URL/fileId cannot represent different hashes, and mapped mode remains read-only", async () => {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  try {
    const mapped = new Map();
    const mappable = assets.filter((a) => !LOCAL_ONLY_ASSETS.has(a.path));
    const remote = mappable.map(({ path, sha256, size, mime }, i) => {
      if (!mapped.has(sha256))
        mapped.set(sha256, {
          fileId: "object-" + i,
          url: "https://public.invalid/object-" + i,
        });
      return { path, sha256, size, mediaType: mime, ...mapped.get(sha256) };
    });
    const mediaMap = { version: 1, assets: remote };
    const first = await importContent({ db, manifest, assets, mediaMap });
    assert.equal(first.assets, 49);
    assert.equal(mapped.size, new Set(mappable.map((a) => a.sha256)).size);
    assert.equal(first.remoteAssets, 41);
    assert.equal(first.localAssets, 8);
    assert.equal(first.changed, true);
    assert.equal(
      (await importContent({ db, manifest, assets, mediaMap })).changed,
      false
    );
    const other = structuredClone(mediaMap);
    const collision = other.assets.find(
      (a) => a.sha256 !== other.assets[0].sha256
    );
    collision.fileId = other.assets[0].fileId;
    await assert.rejects(() =>
      importContent({ db, manifest, assets, mediaMap: other, replace: true })
    );
    const api = await createContent({ db, env: { REQUIRE_D1V_STORAGE: "1" } });
    const get = await api.route(
      new Request("https://community.test/api/public/pages/home")
    );
    assert.equal(get.status, 200);
    const post = await api.route(
      new Request("https://community.test/api/public/pages/home", {
        method: "POST",
      })
    );
    assert.equal(post.status, 405);
  } finally {
    await db.close();
  }
});
