import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createSubmissionRouter } from "../apps/api/src/submissions/index.mjs";
import { openDatabase } from "../apps/api/src/db.mjs";
import { createApp } from "../apps/api/src/app.mjs";
import { authStore } from "../apps/api/src/auth/store.mjs";

const origin = "https://community.example.test";
const member = "/api/member/submissions",
  queue = "/api/admin/submissions";
const header = (revision) => ({ "If-Match": '"' + revision + '"' });
const schema = await readFile(
  new URL("../apps/api/src/submissions/schema.sql", import.meta.url),
  "utf8"
);
const sample = (more = {}) => ({
  kind: "event",
  title: "合成测试活动",
  city: "南昌",
  eventDate: "2027-03-14",
  summary: "仅用于合成测试的交流活动，不会投递到线上。",
  requestId: randomUUID(),
  ...more,
});
const proposal = (more = {}) => {
  const v = sample({ kind: "collaboration", title: "合成共创邀请", ...more });
  delete v.eventDate;
  return v;
};
async function fixture(t, { migrate = true } = {}) {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  const handle = await createApp({
    db,
    env: { PUBLIC_ORIGIN: origin, AUTH_SECRET: "fixture-only-".repeat(5) },
    fetchImpl: async () => {
      throw new Error("no network in fixture");
    },
  });
  if (migrate) {
    await db.exec(schema);
    await db.exec(schema);
  }
  const store = authStore(db, { initializeSchema: false });
  const cookies = {};
  for (const who of [
    "alice",
    "bob",
    "partial",
    "pending",
    "rejected",
    "admin",
  ]) {
    await db
      .prepare("INSERT INTO auth_users(id,email,role) VALUES(?,?,?)")
      .run(who, who + "@example.test", who === "admin" ? "admin" : "member");
    cookies[who] =
      "__Host-jx_session=" +
      (await db.transaction((tx) =>
        store.session(tx, who, null, Math.floor(Date.now() / 1000))
      ));
    if (who !== "partial")
      await db
        .prepare(
          "INSERT INTO private_member_profiles(user_id,draft_json,revision,completed_at,updated_at) VALUES(?,?,1,?,?)"
        )
        .run(
          who,
          JSON.stringify({
            contactValue: "private-test-contact",
            nickname: "private-nickname",
          }),
          "2026-01-01",
          "2026-01-01"
        );
    if (!["pending", "partial"].includes(who))
      await db
        .prepare(
          "INSERT INTO admin_member_reviews VALUES(?,?,1,'admin','2026-01-01')"
        )
        .run(who, who === "rejected" ? "rejected" : "approved");
  }
  async function call(path, who = "alice", method = "GET", data, headers = {}) {
    const res = await handle(
      new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          Cookie: cookies[who] || "",
          "X-Profile-Owner": who || "",
          ...headers,
        },
        ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
      })
    );
    return { status: res.status, body: await res.json(), headers: res.headers };
  }
  const review = (id, decision, revision = 1) =>
    call(
      queue + "/" + id + "/review",
      "admin",
      "POST",
      { decision, confirm: true },
      header(revision)
    );
  async function seed() {
    const data = { seed: true, mode: "local" };
    const pre = await call(
      "/api/admin/import/preview",
      "admin",
      "POST",
      data,
      header("uninitialized")
    );
    assert.equal(pre.status, 200);
    const done = await call(
      "/api/admin/import/commit",
      "admin",
      "POST",
      { ...data, previewDigest: pre.body.previewDigest, confirm: true },
      header("uninitialized")
    );
    assert.equal(done.status, 200);
  }
  return { db, call, review, seed };
}
test("additive explicit provisioning: no runtime DDL, missing migration only disables submissions", async (t) => {
  const { db, call } = await fixture(t, { migrate: false });
  assert.equal((await call("/api/health", null)).status, 200);
  const r = await call(member);
  assert.equal(r.status, 503);
  assert.equal(r.body.error, "submissions_unavailable");
  assert.equal((await call(member, "alice", "POST", sample())).status, 503);
  assert.equal((await call("/api/me")).status, 200);
  assert.equal((await call("/api/admin/me", "admin")).status, 200);
  await db.exec(schema);
  assert.equal((await call(member)).status, 200);
});
test("signed-in read-only lanes and membership checks, exact owner and CSRF", async (t) => {
  const { call } = await fixture(t);
  assert.equal((await call(member, null)).status, 401);
  assert.equal((await call(member, null, "POST", sample())).status, 401);
  for (const [who, state] of [
    ["partial", "incomplete"],
    ["pending", "pending"],
    ["rejected", "rejected"],
    ["alice", "approved"],
  ]) {
    const r = await call(member, who);
    assert.equal(r.status, 200);
    assert.equal(r.body.membership, state);
    assert.equal(r.body.canSubmit, state === "approved");
    assert.match(r.headers.get("cache-control"), /private, no-store/);
    if (state !== "approved")
      assert.equal((await call(member, who, "POST", sample())).status, 403);
    assert.equal((await call(queue, who)).status, 403);
  }
  assert.equal(
    (
      await call(member, "alice", "POST", sample(), {
        Origin: "https://other.example.test",
      })
    ).status,
    403
  );
  assert.equal(
    (
      await call(member, "alice", "POST", sample(), {
        "X-Profile-Owner": "bob",
      })
    ).status,
    409
  );
  assert.equal(
    (await call(member, "alice", "POST", sample(), { "X-Profile-Owner": "" }))
      .status,
    409
  );
  assert.equal(
    (
      await call(member, "alice", "POST", sample(), {
        "Content-Type": "text/plain",
      })
    ).status,
    415
  );
  assert.equal((await call(member + "?owner=bob")).status, 422);
  for (const method of ["PUT", "PATCH", "DELETE"])
    assert.equal((await call(member, "alice", method)).status, 405);
  assert.equal(
    (await call("/api/admin/content/mutate", "alice", "POST", {})).status,
    403
  );
});
test("only two submission types with bounded plain text, valid date and server-owned fields", async (t) => {
  const { call } = await fixture(t);
  for (const v of [
    sample({ authorId: "bob" }),
    sample({ status: "published" }),
    sample({ kind: "gallery" }),
    sample({ city: "" }),
    sample({ title: "<b>decorated</b>" }),
    sample({ summary: "x".repeat(1001) }),
    sample({ eventDate: "2027-02-30" }),
    sample({ requestId: "not-an-id" }),
    sample({ kind: "collaboration" }),
    sample({ title: [] }),
  ])
    assert.equal((await call(member, "alice", "POST", v)).status, 422);
  assert.equal(
    (await call(member, "alice", "POST", sample({ summary: "x".repeat(9000) })))
      .status,
    413
  );
  const r = await call(member, "alice", "POST", proposal());
  assert.equal(r.status, 201);
  assert.equal(r.body.item.eventDate, null);
  assert.equal(r.body.item.kind, "collaboration");
  assert.equal(r.body.item.revision, 1);
  assert.equal(r.body.item.status, "pending");
});
test("owner-scoped records and retry-safe once-only create under concurrent requests", async (t) => {
  const { db, call } = await fixture(t);
  const v = sample();
  const rs = await Promise.all([
    call(member, "alice", "POST", v),
    call(member, "alice", "POST", v),
  ]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 201]);
  assert.equal(rs[0].body.item.id, rs[1].body.item.id);
  assert.equal(
    (await call(member, "alice", "POST", { ...v, title: "变更内容" })).body
      .error,
    "request_id_conflict"
  );
  assert.equal(
    (await call(member, "alice", "POST", { ...v, requestId: randomUUID() }))
      .body.error,
    "duplicate_submission"
  );
  assert.equal((await call(member, "bob")).body.total, 0);
  assert.equal((await call(member)).body.total, 1);
  assert.equal((await call(member + "?offset=1")).body.items.length, 0);
  assert.equal((await call(queue + "?status=pending", "admin")).body.total, 1);
  assert.equal((await call(member, "bob", "POST", v)).status, 201); // replay token is per-user
  await call(member, "alice", "POST", proposal());
  await call(member, "alice", "POST", sample({ title: "第三个活动" }));
  assert.equal(
    (await call(member, "alice", "POST", sample({ title: "第四个活动" })))
      .status,
    429
  );
  assert.equal((await call(member, "alice", "POST", v)).status, 200);
  const audit = await db
    .prepare(
      "SELECT changes_json FROM admin_audit WHERE action='submission_created'"
    )
    .all();
  assert.equal(audit.length, 4);
  assert.ok(audit.every((a) => a.changes_json === "{}"));
});
test("approval publishes once to the correct existing CMS page; publication is editable/removable, never respawned by a retry", async (t) => {
  const { db, call, review, seed } = await fixture(t);
  await seed();
  for (const [v, page, section, kind] of [
    [sample(), "events", "community-member-events", "member-event"],
    [
      proposal(),
      "solutions",
      "community-member-collaborations",
      "member-collaboration",
    ],
  ]) {
    const created = await call(member, "alice", "POST", v);
    const id = created.body.item.id;
    const pubPath = "/api/public/pages/" + page;
    const pre = await call(pubPath, null);
    assert.ok(!JSON.stringify(pre.body).includes(v.title));
    const revisionBefore = (await call("/api/admin/content", "admin")).body
      .revision;
    assert.equal(
      (
        await call(
          queue + "/" + id + "/review",
          "bob",
          "POST",
          { decision: "publish", confirm: true },
          header(1)
        )
      ).status,
      403
    );
    assert.equal(
      (
        await call(queue + "/" + id + "/review", "admin", "POST", {
          decision: "publish",
          confirm: true,
        })
      ).status,
      428
    );
    assert.equal(
      (
        await call(
          queue + "/" + id + "/review",
          "admin",
          "POST",
          { decision: "publish", confirm: false },
          header(1)
        )
      ).status,
      422
    );
    const reviews = await Promise.all([
      review(id, "publish"),
      review(id, "publish"),
    ]);
    assert.deepEqual(
      reviews.map((r) => r.status).sort(),
      [200, 409],
      JSON.stringify(reviews.map((r) => r.body))
    );
    const publicResult = await call(pubPath, null);
    assert.equal(publicResult.status, 200);
    const serialized = JSON.stringify(publicResult.body);
    assert.ok(serialized.includes(v.title));
    assert.ok(serialized.includes(v.summary));
    for (const privateValue of [
      "private-test-contact",
      "alice@example.test",
      "private-nickname",
      v.requestId,
    ])
      assert.ok(!serialized.includes(privateValue));
    assert.equal((await review(id, "reject", 2)).status, 409);
    const editor = (await call("/api/admin/content", "admin")).body;
    const publishedSection = editor.manifest.pages
      .find((p) => p.slug === page)
      .sections.find((s) => s.key === section);
    const entry = publishedSection.entries.find((e) => e.kind === kind);
    assert.equal(entry.city, v.city);
    assert.equal(entry.summary, v.summary);
    // The public payload must never retain a second stale copy after an
    // editor corrects or redacts text in the authoritative fields.
    assert.deepEqual(entry.node.children, []);
    const edited = await call(
      "/api/admin/content/mutate",
      "admin",
      "POST",
      {
        type: "entry",
        action: "update",
        pageSlug: page,
        sectionKey: section,
        entryKey: entry.key,
        value: { summary: "审核后编辑的公开说明" },
      },
      header(editor.revision)
    );
    assert.equal(edited.status, 200);
    const currentPublic = JSON.stringify((await call(pubPath, null)).body);
    assert.ok(currentPublic.includes("审核后编辑的公开说明"));
    assert.ok(!currentPublic.includes(v.summary));
    assert.equal(
      (
        await call(
          "/api/admin/content/mutate",
          "admin",
          "POST",
          {
            type: "entry",
            action: "delete",
            pageSlug: page,
            sectionKey: section,
            entryKey: entry.key,
            confirmDeletes: true,
          },
          header(revisionBefore)
        )
      ).status,
      409
    );
    assert.equal(
      (
        await call(
          "/api/admin/content/mutate",
          "admin",
          "POST",
          {
            type: "entry",
            action: "delete",
            pageSlug: page,
            sectionKey: section,
            entryKey: entry.key,
            confirmDeletes: true,
          },
          header(edited.body.revision)
        )
      ).status,
      200
    );
    assert.equal((await call(member, "alice", "POST", v)).status, 200);
    assert.ok(
      !JSON.stringify((await call(pubPath, null)).body).includes(v.title)
    );
  }
  assert.equal(
    (
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM admin_audit WHERE action='submission_published'"
        )
        .get()
    ).n,
    2
  );
  assert.equal(
    (
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM admin_audit WHERE action='submission_review'"
        )
        .get()
    ).n,
    2
  );
});
test("rejection, changed author eligibility and publication failure are fail-closed and atomic", async (t) => {
  const { db, call, review } = await fixture(t);
  const id = (await call(member, "alice", "POST", sample())).body.item.id;
  assert.equal((await review(id, "publish")).status, 409); // no editorial snapshot
  let row = (await call(member)).body.items[0];
  assert.equal(row.status, "pending");
  assert.equal(row.revision, 1);
  await db
    .prepare(
      "UPDATE admin_member_reviews SET status='rejected' WHERE user_id=?"
    )
    .run("alice");
  assert.equal((await review(id, "publish")).status, 403);
  assert.equal((await review(id, "reject")).status, 200);
  assert.equal((await review(id, "publish", 2)).status, 409);
  row = (await call(member)).body.items[0];
  assert.equal(row.status, "rejected");
  assert.equal(row.revision, 2);
  assert.equal((await call(queue + "?status=rejected", "admin")).body.total, 1);
});

test("reserved workspace routes cannot be shadowed by CMS; revoked moderators cannot read or mutate with stale auth", async (t) => {
  const { db, call, seed } = await fixture(t);
  await seed();
  const editor = (await call("/api/admin/content", "admin")).body;
  const value = editor.manifest.pages.find((p) => p.slug === "events");
  for (const slug of [
    "workspace",
    "workspace/posts",
    "profile",
    "profile/posts",
  ]) {
    const r = await call(
      "/api/admin/content/mutate",
      "admin",
      "POST",
      {
        type: "page",
        action: "create",
        value: { ...value, slug },
      },
      header(editor.revision)
    );
    assert.equal(r.status, 422);
    assert.equal(r.body.message, "该页面地址与系统路由冲突。");
  }
  const created = await call(member, "alice", "POST", sample());
  const stale = { id: "admin", role: "admin", email: "admin@example.test" };
  const route = createSubmissionRouter({ db, env: { PUBLIC_ORIGIN: origin } });
  await db
    .prepare("UPDATE auth_users SET role='member' WHERE id=?")
    .run(stale.id);
  assert.equal((await route(new Request(origin + queue), stale)).status, 403);
  assert.equal(
    (
      await route(
        new Request(origin + queue + "/" + created.body.item.id + "/review", {
          method: "POST",
          headers: {
            Origin: origin,
            "X-Profile-Owner": stale.id,
            "Content-Type": "application/json",
            ...header(1),
          },
          body: JSON.stringify({ decision: "reject", confirm: true }),
        }),
        stale
      )
    ).status,
    403
  );
});
