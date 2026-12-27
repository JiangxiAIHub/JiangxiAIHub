import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../apps/api/src/db.mjs";
import {
  createContent,
  collectAssets,
  importContent,
} from "../apps/api/src/content/index.mjs";

const manifest = JSON.parse(
  await readFile(
    new URL("../apps/api/content/public-pages.json", import.meta.url)
  )
);
const assets = await collectAssets({
  rootDir: fileURLToPath(new URL("..", import.meta.url)),
});
const request = (slug) =>
  new Request("https://fixture.invalid/api/public/pages/" + slug);
const open = async () =>
  process.env.NAV_TEST_DB_ADAPTER
    ? (await import(process.env.NAV_TEST_DB_ADAPTER)).openDatabase()
    : openDatabase({ DATABASE_PATH: ":memory:" });

test("cold, warm and changed snapshots each use one public-only statement; a retraction/DB failure never serves stale", async () => {
  const db = await open();
  try {
    const slot = {},
      seen = [];
    // Count and inspect only test SQL results, never production traffic.
    const observed = {
      dialect: db.dialect,
      prepare(sql) {
        assert.doesNotMatch(
          sql,
          /private_|admin_|auth_|for update|advisory|begin/i
        );
        return {
          get: async (...args) => {
            const row = await db.prepare(sql).get(...args);
            seen.push({
              known: args[0],
              revision: row?.revision,
              hadPayload: row?.pageRows != null,
            });
            return row;
          },
        };
      },
    };
    const handler = () =>
      createContent({
        db: observed,
        initializeSchema: false,
        publicReads: { slot, requestScoped: true },
      });
    const read = async (slug = "home") =>
      (await handler()).route(request(slug));
    const first = await importContent({ db, manifest, assets });
    // Concurrent root chrome + page share a request, NOT a global promise.
    const scoped = await handler();
    const [home, chrome] = await Promise.all(
      ["home", "chrome"].map((s) => scoped.route(request(s)))
    );
    assert.equal((await home.json()).page.slug, "home");
    assert.equal((await chrome.json()).page.slug, "chrome");
    assert.deepEqual(seen, [
      { known: "", revision: first.revision, hadPayload: true },
    ]);
    const warm = await read("events");
    assert.match(warm.headers.get("Cache-Control"), /no-store/);
    assert.equal((await warm.json()).page.slug, "events");
    assert.deepEqual(seen.at(-1), {
      known: first.revision,
      revision: first.revision,
      hadPayload: false,
    });
    const edited = structuredClone(manifest),
      page = edited.pages.find((p) => p.slug === "home");
    page.title = "可见版本更新";
    const second = await importContent({
      db,
      manifest: edited,
      assets,
      replace: true,
    });
    const current = await read();
    assert.equal((await current.json()).page.title, page.title);
    assert.deepEqual(seen.at(-1), {
      known: first.revision,
      revision: second.revision,
      hadPayload: true,
    });
    await db.exec("DELETE FROM editorial_revision");
    assert.equal((await read()).status, 503);
    await importContent({ db, manifest, assets, replace: true });
    assert.equal((await read()).status, 200);
    await db.exec("DROP TABLE editorial_revision");
    assert.equal((await read()).status, 503);
  } finally {
    await db.close();
  }
});
