import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  verifyAssets,
  objectName,
  stageAssets,
} from "../scripts/d1v-storage.mjs";

test("D1V aliases share checksummed bytes, verification performs anonymous reads only", async () => {
  const bytes = Buffer.from("fixture only"),
    sha256 = createHash("sha256").update(bytes).digest("hex"),
    size = bytes.length;
  const asset = { path: "/img/one.webp", sha256, size, mime: "image/webp" };
  const assets = [asset, { ...asset, path: "/img/two.webp" }];
  const ids = { version: 1, objects: [{ sha256, fileId: "test-file-id" }] };
  let reads = 0;
  const provider = async (url, options) => {
    reads++;
    assert.equal(url, "https://storage.d1v.ai/public/files/test-file-id");
    assert.deepEqual(options.headers, { Accept: "image/webp" });
    return new Response(bytes, { headers: { "Content-Type": "image/webp" } });
  };
  const r = await verifyAssets(assets, ids, provider);
  assert.equal(reads, 1);
  assert.equal(r.assets.length, 2);
  assert.equal(r.assets[0].url, r.assets[1].url);
  assert.equal(objectName(asset), sha256 + ".webp");
  await assert.rejects(() =>
    verifyAssets(assets, { version: 1, objects: [] }, provider)
  );
  await assert.rejects(() =>
    verifyAssets(
      assets,
      { version: 1, objects: [{ sha256, fileId: ".." }] },
      provider
    )
  );
  await assert.rejects(() =>
    verifyAssets(
      assets,
      ids,
      async () =>
        new Response("bad bytes", { headers: { "Content-Type": "image/webp" } })
    )
  );
  await assert.rejects(() =>
    verifyAssets(
      assets,
      ids,
      async () =>
        new Response(bytes, { headers: { "Content-Type": "image/png" } })
    )
  );
});

test("stage uses the versioned source only and refuses stale files before a bulk upload", async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), "jx-storage-stage-"));
  try {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const first = await stageAssets(root, temporary);
    assert.equal(first.assets.length, 49);
    assert.equal(first.objects.length, 48);
    assert.equal(
      first.objects.reduce((sum, a) => sum + a.size, 0),
      4555330
    );
    assert.deepEqual(await stageAssets(root, temporary), first);
    await writeFile(
      path.join(temporary, "stale.webp"),
      "not in the curated inventory"
    );
    await assert.rejects(
      () => stageAssets(root, temporary),
      /Archive the old staging directory/
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
