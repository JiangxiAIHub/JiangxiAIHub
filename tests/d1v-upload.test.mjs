import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uploadInventory } from "../scripts/d1v-upload.mjs";
const bytes = Buffer.from("only synthetic test bytes");
const sha256 = createHash("sha256").update(bytes).digest("hex"),
  object = sha256 + ".png";
const mime = "image/png";
const first = {
  path: "/img/test.png",
  sha256,
  size: bytes.length,
  mime,
  object,
};
const env = {
  D1V_PROJECT_ID: "synthetic-dev",
  STORAGE_BASE_URL: "https://storage.d1v.ai",
  STORAGE_API_KEY: "SYNTHETIC-ONLY",
};
const fixture = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jx-upload-fixture-")),
    stageDir = join(dir, "stage"),
    stateDir = join(dir, "state");
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(stageDir);
  await writeFile(join(stageDir, object), bytes);
  const inventory = {
    version: 1,
    assets: [first, { ...first, path: "/img/alias.png" }],
    objects: [{ sha256, size: bytes.length, mime, object }],
  };
  return {
    inventory,
    stageDir,
    stateDir,
    env,
    projectId: "synthetic-dev",
    confirmed: true,
  };
};
const signedURL =
  "https://fixture.r2.cloudflarestorage.com/object?X-Amz-Signature=synthetic";
function mock(options = {}) {
  const seen = [];
  let uploaded = false,
    completed = false;
  const fetchImpl = async (url, init) => {
    seen.push({
      url: new URL(url).origin + " " + new URL(url).pathname,
      method: init.method || "GET",
    });
    if (url === "https://storage.d1v.ai/api/files/upload/init") {
      assert.equal(init.headers.Authorization, "Bearer SYNTHETIC-ONLY");
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), {
        filename: object,
        size: bytes.length,
        mimeType: mime,
        visibility: "public",
      });
      return Response.json({
        data: {
          fileId: "fake-object",
          sessionId: "fake-session",
          uploadUrl: options.badTarget
            ? "https://outside.invalid/x?sig=fake"
            : signedURL,
          uploadHeaders: { "Content-Type": mime },
        },
      });
    }
    if (url === signedURL) {
      assert.equal(init.method, "PUT");
      assert.deepEqual(init.headers, { "Content-Type": mime });
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.deepEqual(Buffer.from(init.body), bytes);
      uploaded = true;
      return new Response(null, { status: 200 });
    }
    if (url === "https://storage.d1v.ai/api/files/upload/complete") {
      assert.ok(uploaded);
      assert.deepEqual(JSON.parse(init.body), { sessionId: "fake-session" });
      if (options.failComplete) throw Error("synthetic network interruption");
      completed = true;
      return Response.json({
        data: { file: { id: "fake-object", visibility: "public" } },
      });
    }
    if (url === "https://storage.d1v.ai/public/files/fake-object") {
      assert.equal(init.headers.Authorization, undefined);
      return completed
        ? new Response(bytes, { headers: { "Content-Type": mime } })
        : new Response(null, { status: 404 });
    }
    assert.fail("Unexpected destination");
  };
  return { seen, fetchImpl };
}
test("official three-step upload uses digest name, no key on signed PUT/readback, deduplicates aliases, and resumes without re-upload", async (t) => {
  const args = await fixture(t),
    provider = mock();
  const firstResult = await uploadInventory({
    ...args,
    fetchImpl: provider.fetchImpl,
  });
  assert.deepEqual(firstResult, {
    paths: 2,
    unique: 1,
    newUploads: 1,
    bytes: bytes.length,
  });
  const map = JSON.parse(
    await readFile(join(args.stateDir, "d1v-assets.json"), "utf8")
  );
  assert.equal(map.assets.length, 2);
  assert.equal(map.assets[0].fileId, map.assets[1].fileId);
  assert.equal(map.assets[0].sha256, sha256);
  const resumed = await uploadInventory({
    ...args,
    fetchImpl: provider.fetchImpl,
  });
  assert.equal(resumed.newUploads, 0);
  assert.equal(
    provider.seen.filter((x) => x.url.endsWith("/upload/init")).length,
    1
  );
  assert.equal(provider.seen.filter((x) => x.method === "PUT").length, 1);
});
test("unconfirmed or wrong project fails before network; unknown signed destination sends no bytes", async (t) => {
  const args = await fixture(t),
    provider = mock({ badTarget: true });
  await assert.rejects(() =>
    uploadInventory({
      ...args,
      projectId: "wrong",
      fetchImpl: provider.fetchImpl,
    })
  );
  await assert.rejects(() =>
    uploadInventory({
      ...args,
      confirmed: false,
      fetchImpl: provider.fetchImpl,
    })
  );
  assert.equal(provider.seen.length, 0);
  await assert.rejects(() =>
    uploadInventory({ ...args, fetchImpl: provider.fetchImpl })
  );
  assert.equal(provider.seen.length, 1);
  assert.match(provider.seen[0].url, /upload\/init$/);
  // A pending receipt prevents a blind second initialization; failed public readback stops.
  await assert.rejects(() =>
    uploadInventory({ ...args, fetchImpl: provider.fetchImpl })
  );
  assert.equal(
    provider.seen.filter((x) => x.url.endsWith("/upload/init")).length,
    1
  );
});
test("an interrupted completion leaves a pending private receipt, never creates a replacement object blindly", async (t) => {
  const args = await fixture(t),
    provider = mock({ failComplete: true });
  await assert.rejects(() =>
    uploadInventory({ ...args, fetchImpl: provider.fetchImpl })
  );
  const j = JSON.parse(
    await readFile(join(args.stateDir, "d1v-upload-receipts.json"), "utf8")
  );
  assert.equal(j.objects[0].state, "pending");
  assert.equal(j.objects[0].fileId, "fake-object");
  await assert.rejects(() =>
    uploadInventory({ ...args, fetchImpl: provider.fetchImpl })
  );
  assert.equal(
    provider.seen.filter((x) => x.url.endsWith("/upload/init")).length,
    1
  );
  await assert.rejects(
    () => readFile(join(args.stateDir, "d1v-assets.json"), "utf8"),
    { code: "ENOENT" }
  );
});
