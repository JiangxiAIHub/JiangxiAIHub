import test from "node:test";
import assert from "node:assert/strict";
import { requestAPI } from "../apps/web/app/lib/api.server.js";
import { apiBodyLimit } from "../apps/api/src/limits.mjs";

test("single-runtime server loader uses trusted API boundary and canonical configured origin", async () => {
  const key = Symbol.for("jiangxi.community.internal-api");
  const previous = globalThis[key],
    origin = process.env.PUBLIC_ORIGIN;
  process.env.PUBLIC_ORIGIN = "https://preview.example.test";
  let calls = 0;
  try {
    globalThis[key] = async (request) => {
      calls++;
      assert.equal(
        request.url,
        "https://preview.example.test/api/admin/session"
      );
      assert.equal(request.headers.get("cookie"), "test-session=opaque");
      return Response.json({ admin: true });
    };
    const result = await requestAPI("/api/admin/session", {
      headers: { cookie: "test-session=opaque" },
    });
    assert.deepEqual(await result.json(), { admin: true });
    assert.equal(calls, 1);
    await assert.rejects(() => requestAPI("https://outside.invalid/"));
    await assert.rejects(() => requestAPI("/api/../../other"));
    assert.equal(calls, 1);
  } finally {
    globalThis[key] = previous;
    if (origin === undefined) delete process.env.PUBLIC_ORIGIN;
    else process.env.PUBLIC_ORIGIN = origin;
  }
});

test("admin snapshots have a bounded larger request cap only at explicit routes", () => {
  assert.equal(apiBodyLimit("/api/admin/content?x=y", "PUT"), 1048576);
  assert.equal(
    apiBodyLimit("/api/admin/content/import/commit", "POST"),
    1048576
  );
  assert.equal(apiBodyLimit("/api/admin/import/preview", "POST"), 1048576);
  assert.equal(apiBodyLimit("/api/admin/content/mutate", "POST"), 65536);
  assert.equal(apiBodyLimit("/api/me/onboarding", "PATCH"), 65536);
  assert.equal(apiBodyLimit("/api/auth/email/verify", "POST"), 65536);
});
