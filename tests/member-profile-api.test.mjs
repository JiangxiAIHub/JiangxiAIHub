import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { openDatabase } from "../apps/api/src/db.mjs";
import { createApp } from "../apps/api/src/app.mjs";
import { authStore } from "../apps/api/src/auth/store.mjs";
const origin = "https://community.example.test",
  endpoint = "/api/member/profile",
  prefs = endpoint + "/preferences",
  pub = "/api/public/profiles/";
const seed = {
  nickname: "合成昵称",
  hometown: "南昌",
  roles: ["academic", "other"],
  school: "合成大学",
  otherRole: "志愿者",
  introduction: "合成测试介绍",
  contactType: "wechat",
  contactValue: "fixture_wechat",
};
const schema = await readFile(
  new URL("../apps/api/src/profile/preferences-v1.sql", import.meta.url),
  "utf8"
);
const submitSchema = await readFile(
  new URL("../apps/api/src/submissions/schema.sql", import.meta.url),
  "utf8"
);
const headers = (rev) => ({ "If-Match": '"' + rev + '"' });
const env = {
  PUBLIC_ORIGIN: origin,
  AUTH_SECRET: "fixture-only-profile-key".repeat(4),
};
async function fixture(t, { migrate = true, databasePath = ":memory:" } = {}) {
  const db = await openDatabase({ DATABASE_PATH: databasePath });
  t.after(() => db.close());
  const handle = await createApp({
    db,
    env,
    fetchImpl: async () => {
      throw Error("offline fixture");
    },
  });
  if (migrate) {
    await db.exec(schema);
    await db.exec(submitSchema);
  }
  const store = authStore(db, { initializeSchema: false }),
    cookies = {};
  for (const who of [
    "alice",
    "bob",
    "incomplete",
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
    if (who !== "incomplete")
      await db
        .prepare("INSERT INTO private_member_profiles VALUES(?,?,1,?,?)")
        .run(
          who,
          JSON.stringify({
            ...seed,
            ...(who === "bob" ? { nickname: "另一人" } : {}),
            unrecognizedInternal: "do-not-expose",
          }),
          "2026-01-01",
          "2026-01-01"
        );
    if (!["pending", "incomplete"].includes(who))
      await db
        .prepare(
          "INSERT INTO admin_member_reviews VALUES(?,?,1,'admin','2026-01-01')"
        )
        .run(who, who === "rejected" ? "rejected" : "approved");
  }
  async function call(
    url = endpoint,
    who = "alice",
    method = "GET",
    data,
    extra = {}
  ) {
    const r = await handle(
      new Request(origin + url, {
        method,
        headers: {
          Origin: origin,
          Cookie: cookies[who] || "",
          "X-Profile-Owner": who ?? "",
          "Content-Type": "application/json",
          ...extra,
        },
        ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
      })
    );
    return { status: r.status, body: await r.json(), headers: r.headers };
  }
  const set = (body, revision, who = "alice", extra = {}) =>
    call(prefs, who, "PATCH", body, { ...headers(revision), ...extra });
  const edit = (profile, revision, who = "alice", extra = {}) =>
    call(
      endpoint,
      who,
      "PATCH",
      { profile },
      { ...headers(revision), ...extra }
    );
  return { db, call, set, edit };
}
test("no implicit setup or public backfill; legacy login and onboarding continue", async (t) => {
  const { db, call } = await fixture(t, { migrate: false });
  assert.equal((await call()).status, 503);
  const me = await call("/api/me");
  assert.equal(me.status, 200);
  assert.match(me.body.user.avatarPreset, /^cloud-cat-(?:0[1-9]|1[0-2])$/);
  assert.equal((await call(pub + randomUUID(), null)).status, 404);
  assert.equal(
    (await call("/api/me/onboarding", "alice", "POST", {})).body.error,
    "already_completed"
  );
  await db.exec(schema);
  const v = await call();
  assert.equal(v.status, 200);
  assert.equal(v.body.preferences.published, false);
  assert.equal(v.body.preferences.publicId, null);
  assert.equal(v.body.profile.unrecognizedInternal, undefined);
  assert.deepEqual(v.body.preferences.visibility, {
    nickname: true,
    avatar: true,
    hometown: false,
    roles: false,
    school: false,
    otherRole: false,
    introduction: false,
    wechat: false,
    phone: false,
  });
  assert.equal(
    (
      await db
        .prepare("SELECT COUNT(*) AS n FROM private_member_profile_preferences")
        .get()
    ).n,
    0
  );
  assert.equal(
    (await call()).body.preferences.avatarPreset,
    me.body.user.avatarPreset
  );
});
test("member-only completed personal updates, version and same-origin owner; approved remains approved", async (t) => {
  const { db, call, set, edit } = await fixture(t);
  assert.equal((await call(endpoint, null)).status, 401);
  assert.equal(
    (
      await call(endpoint, "bob", "GET", undefined, {
        "X-Profile-Owner": "alice",
      })
    ).status,
    409
  );
  assert.equal(
    (await call(endpoint, "alice", "GET")).body.profile.nickname,
    seed.nickname
  );
  assert.equal((await call(endpoint, "bob")).body.profile.nickname, "另一人");
  assert.equal(
    (
      await edit({ nickname: "变更" }, 1, "alice", {
        Origin: "https://other.example",
      })
    ).status,
    403
  );
  assert.equal(
    (await edit({ nickname: "变更" }, 1, "alice", { "X-Profile-Owner": "" }))
      .status,
    409
  );
  assert.equal(
    (await edit({ nickname: "变更" }, 1, "alice", { "If-Match": "" })).status,
    428
  );
  assert.equal((await edit({ nickname: "变更" }, 1, "incomplete")).status, 403);
  assert.equal((await set({ published: true }, 0, "incomplete")).status, 403);
  for (const who of ["pending", "rejected"])
    assert.equal((await set({ published: true }, 0, who)).status, 403);
  for (const patch of [
    { role: "admin" },
    { status: "approved" },
    { user_id: "bob" },
    { contactValue: "bad@value" },
    { hometown: "invalid" },
  ])
    assert.equal((await edit(patch, 1)).status, 422);
  const e = await edit({ nickname: "编辑后称呼" }, 1);
  assert.equal(e.status, 200);
  assert.equal(e.body.profile.nickname, "编辑后称呼");
  assert.equal(e.body.profile.contactValue, seed.contactValue);
  assert.equal(e.body.profile.school, seed.school);
  assert.equal(e.body.profile.revision, 2);
  assert.equal(e.body.membership, "approved");
  assert.equal(e.body.preferences.revision, 1);
  assert.equal(e.body.preferences.visibility.nickname, false);
  assert.deepEqual(
    {
      ...(await db
        .prepare(
          "SELECT status,revision FROM admin_member_reviews WHERE user_id='alice'"
        )
        .get()),
    },
    { status: "approved", revision: 1 }
  );
  assert.equal((await edit({ nickname: "另一个标签页" }, 1)).status, 409);
  assert.equal((await set({ published: true }, 0)).status, 409);
});
test("publish strict whitelist, private owner only and opt-in per field; no-store and unguessable token", async (t) => {
  const { call, set } = await fixture(t);
  const p = await set(
    {
      published: true,
      avatarPreset: "cloud-cat-07",
      visibility: {
        hometown: true,
        roles: true,
        school: true,
        otherRole: true,
        introduction: true,
      },
    },
    0
  );
  assert.equal(p.status, 200);
  const id = p.body.preferences.publicId;
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.equal((await call("/api/me")).body.user.avatarPreset, "cloud-cat-07");
  const open = await call(pub + id, null);
  assert.equal(open.status, 200);
  assert.match(open.headers.get("Cache-Control"), /no-store/);
  assert.equal(open.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.deepEqual(open.body.profile, {
    publicId: id,
    nickname: seed.nickname,
    avatarPreset: "cloud-cat-07",
    hometown: seed.hometown,
    roles: seed.roles,
    school: seed.school,
    otherRole: seed.otherRole,
    introduction: seed.introduction,
  });
  for (const key of [
    "alice",
    "alice@example.test",
    "fixture_wechat",
    "unrecognizedInternal",
    "do-not-expose",
  ])
    assert.ok(!JSON.stringify(open.body).includes(key));
  assert.equal((await call(pub + "alice", null)).status, 404);
  assert.equal((await call(pub + randomUUID(), null)).status, 404);
  assert.equal((await call(pub + id + "?id=alice", null)).status, 404);
  assert.equal(
    (await call(pub + id, "bob", "PATCH", { publicId: id })).status,
    405
  );
  assert.equal(
    (await set({ avatarPreset: "https://other.example/image.svg" }, 1)).status,
    422
  );
  assert.equal((await set({ visibility: { email: true } }, 1)).status, 422);
  assert.equal(
    (
      await set(
        {
          visibility: {
            hometown: false,
            roles: false,
            school: false,
            otherRole: false,
            introduction: false,
            avatar: false,
          },
        },
        1
      )
    ).status,
    200
  );
  assert.deepEqual((await call(pub + id, null)).body.profile, {
    publicId: id,
    nickname: seed.nickname,
  });
  assert.equal(
    (await set({ published: true, visibility: { nickname: false } }, 2)).body
      .error,
    "empty_public_profile"
  );
  const off = await set({ visibility: { nickname: false } }, 2);
  assert.equal(off.status, 200);
  assert.equal(off.body.preferences.published, false);
  assert.equal((await call(pub + id, null)).status, 404);
});
test("individual contact consent, contact change scrubs old and new values; withdrawal and new tokens", async (t) => {
  const { call, set, edit } = await fixture(t);
  const first = await set({ published: true }, 0);
  const id = first.body.preferences.publicId;
  assert.equal(
    (await set({ visibility: { wechat: true } }, 1)).body.error,
    "contact_consent_required"
  );
  assert.equal(
    (await set({ visibility: { phone: true }, confirmContact: true }, 1)).body
      .error,
    "contact_type_mismatch"
  );
  const yes = await set(
    { visibility: { wechat: true }, confirmContact: true },
    1
  );
  assert.equal(yes.status, 200);
  assert.equal(
    (await call(pub + id, null)).body.profile.wechat,
    seed.contactValue
  );
  const e = await edit(
    { contactType: "phone", contactValue: "+86 12345678901" },
    1
  );
  assert.equal(e.status, 200);
  assert.equal(e.body.preferences.visibility.wechat, false);
  assert.equal(e.body.preferences.visibility.phone, false);
  assert.equal(e.body.preferences.revision, 3);
  const dto = (await call(pub + id, null)).body.profile;
  assert.equal(dto.wechat, undefined);
  assert.equal(dto.phone, undefined);
  assert.equal((await set({ visibility: { phone: true } }, 3)).status, 422);
  assert.equal(
    (await set({ visibility: { phone: true }, confirmContact: true }, 3))
      .status,
    200
  );
  assert.equal(
    (await call(pub + id, null)).body.profile.phone,
    "+86 12345678901"
  );
  const revoked = await set({ published: false }, 4);
  assert.equal(revoked.status, 200);
  assert.equal(revoked.body.preferences.publicId, null);
  assert.equal(revoked.body.preferences.visibility.phone, false);
  assert.equal((await call(pub + id, null)).status, 404);
  const repub = await set({ published: true }, 5);
  assert.equal(repub.status, 200);
  assert.notEqual(repub.body.preferences.publicId, id);
  assert.equal(
    (await call(pub + repub.body.preferences.publicId, null)).body.profile
      .phone,
    undefined
  );
});
test("concurrent publication/edit conflicts; later moderation invalidates and never silently reopens URL", async (t) => {
  const { db, call, set, edit } = await fixture(t);
  const concurrent = await Promise.all([
    set({ published: true, visibility: { introduction: true } }, 0),
    edit({ introduction: "新隐私内容" }, 1),
  ]);
  assert.equal(concurrent[1].status, 200);
  assert.ok([200, 409].includes(concurrent[0].status));
  const state = (await call()).body;
  if (state.preferences.publicId)
    assert.equal(
      (await call(pub + state.preferences.publicId, null)).body.profile
        .introduction,
      undefined
    );
  const published = await set(
    { published: true, visibility: { nickname: true } },
    state.preferences.revision
  );
  assert.equal(published.status, 200);
  const id = published.body.preferences.publicId;
  await db
    .prepare(
      "UPDATE admin_member_reviews SET status='rejected',revision=revision+1 WHERE user_id='alice'"
    )
    .run();
  assert.equal((await call(pub + id, null)).status, 404);
  assert.equal((await call()).body.preferences.published, false);
  await db
    .prepare(
      "UPDATE admin_member_reviews SET status='approved',revision=revision+1 WHERE user_id='alice'"
    )
    .run();
  assert.equal((await call(pub + id, null)).status, 404);
  const now = (await call()).body;
  const reopen = await set({ published: true }, now.preferences.revision);
  assert.equal(reopen.status, 200);
  assert.notEqual(reopen.body.preferences.publicId, id);
  const baseline = reopen.body.preferences.revision;
  const races = await Promise.all([
    set({ avatarPreset: "cloud-cat-09" }, baseline),
    set({ avatarPreset: "cloud-cat-10" }, baseline),
  ]);
  assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
});
test("explicit CLI migration provisions both tables in one safe local operator action", async (t) => {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "member-workspace-migration-")
  );
  t.after(() => rm(dir, { recursive: true, force: true }));
  const databasePath = path.join(dir, "db.sqlite");
  const { call } = await fixture(t, { migrate: false, databasePath });
  const cli = new URL(
    "../scripts/member-submissions-migrate.mjs",
    import.meta.url
  );
  const invoke = (action) =>
    spawnSync(process.execPath, [cli.pathname, action], {
      env: { PATH: process.env.PATH, DATABASE_PATH: databasePath },
      encoding: "utf8",
    });
  assert.equal(invoke("--check").status, 1);
  assert.equal(invoke("--apply").status, 0);
  assert.equal(invoke("--apply").status, 0);
  assert.equal(invoke("--check").status, 0);
  assert.equal((await call()).status, 200);
  assert.equal((await call("/api/member/submissions")).status, 200);
});
