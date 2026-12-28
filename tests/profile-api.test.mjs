import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openDatabase } from "../apps/api/src/db.mjs";
import { authStore } from "../apps/api/src/auth/store.mjs";
import { auditSql } from "../apps/api/src/admin/store.mjs";
import { createProfile } from "../apps/api/src/profile/index.mjs";
import { HOMETOWNS, ROLES } from "../apps/api/src/profile/validation.mjs";

const origin = "http://community.test";
const a = {
  id: "fixture-a",
  displayName: "甲",
  email: "private-a@example.invalid",
};
const b = { id: "fixture-b", displayName: "乙" };
const me = "/api/me",
  edit = "/api/me/onboarding";
const valid = {
  nickname: " 夏 ",
  contactType: "wechat",
  contactValue: " demo_id ",
  hometown: "南昌",
  roles: ["developer", "academic"],
  school: "测试大学",
  introduction: "认识同城同行",
};
const dbFor = (path) => openDatabase({ DATABASE_PATH: path });
async function service(db) {
  await authStore(db).ready;
  await db.exec(auditSql);
  for (const u of [a, b]) {
    await db.prepare("INSERT INTO auth_users(id) VALUES(?) ON CONFLICT(id) DO NOTHING").run(u.id);
  }
  const profile = await createProfile({ db, env: { PUBLIC_ORIGIN: origin } });
  return async ({
    path = edit,
    method = "PATCH",
    user = a,
    body,
    headers = {},
    raw,
  } = {}) => {
    const result = await profile.route(
      new Request(origin + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          ...headers,
        },
        ...(body !== undefined || raw !== undefined
          ? { body: raw ?? JSON.stringify(body) }
          : {}),
      }),
      user
    );
    if (!result) return null;
    assert.match(result.headers.get("Cache-Control"), /no-store/);
    return { status: result.status, body: await result.json() };
  };
}
async function fresh(t) {
  const db = await dbFor(":memory:");
  t.after(() => db.close());
  return service(db);
}
test("unauthenticated reads contain no profile; API never echoes email or allows owner selection", async (t) => {
  const call = await fresh(t);
  assert.deepEqual((await call({ path: me, method: "GET", user: null })).body, {
    user: null,
    profile: null,
  });
  assert.equal((await call({ user: null, body: valid })).status, 401);
  const view = (await call({ path: me, method: "GET" })).body;
  assert.deepEqual(view.user, { id: a.id, displayName: a.displayName, avatarPreset: "cloud-cat-01" });
  assert.equal(view.profile.completed, false);
  assert.equal(view.profile.revision, 0);
  assert.equal((await call({ body: valid })).status, 200);
  assert.equal(
    (await call({ path: me + "?userId=" + a.id, method: "GET", user: b })).body
      .profile.contactValue,
    ""
  );
  assert.equal(
    (await call({ user: b, body: { userId: a.id, nickname: "不该保存" } }))
      .status,
    422
  );
  assert.equal(
    (
      await call({
        user: b,
        body: { nickname: "不该保存" },
        headers: { "X-Profile-Owner": a.id },
      })
    ).body.error,
    "account_changed"
  );
  assert.equal(
    await call({ path: "/api/members/" + a.id, method: "GET", user: b }),
    null
  );
});
test("draft survives connection close/reopen and signed-out requests; fresh login resumes then completes", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jx-member-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "fixture.sqlite");
  let db = await dbFor(path),
    call = await service(db);
  assert.equal(
    (
      await call({
        body: {
          nickname: valid.nickname,
          roles: ["academic"],
          school: "测试大学",
        },
      })
    ).status,
    200
  );
  assert.equal((await call({ method: "POST", body: {} })).status, 422);
  await db.close();
  db = await dbFor(path);
  t.after(() => db.close());
  call = await service(db);
  assert.equal(
    (await call({ path: me, method: "GET", user: null })).body.profile,
    null
  );
  const draft = (await call({ path: me, method: "GET" })).body.profile;
  assert.equal(draft.nickname, "夏");
  assert.equal(draft.school, "测试大学");
  assert.equal(draft.completed, false);
  const saved = await call({
    method: "POST",
    body: {
      contactType: "phone",
      contactValue: "+81 9000000000",
      hometown: "省外/海外",
      roles: ["creator"],
      introduction: "参加夜校与沙龙",
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.profile.completed, true);
  assert.equal(saved.body.profile.school, "");
  assert.equal(saved.body.profile.revision, 2);
  assert.equal(
    (await call({ body: { nickname: "过时的草稿" } })).body.error,
    "already_completed"
  );
  assert.equal(
    (await call({ path: me, method: "GET" })).body.profile.nickname,
    "夏"
  );
});
test("final validation is specific, conditional, and never sets completion on failure", async (t) => {
  const call = await fresh(t);
  assert.equal(HOMETOWNS.length, 12);
  assert.equal(new Set(HOMETOWNS).size, 12);
  assert.equal(ROLES.length, 6);
  for (const patch of [
    { nickname: " " },
    { contactType: "sms" },
    { contactValue: "123" },
    { contactValue: "bad value" },
    { hometown: "广州" },
    { roles: [] },
    { roles: ["creator", "opc", "other"] },
    { roles: ["developer", "developer"] },
    { roles: ["CEO"] },
    { roles: ["other"], otherRole: " " },
    { introduction: " " },
    { nickname: "甲".repeat(41) },
    { school: "甲".repeat(101) },
    { otherRole: "甲".repeat(101) },
    { introduction: "甲".repeat(1001) },
    { contactValue: "甲".repeat(65) },
    { contactType: "phone", contactValue: "+81 invalid" },
    { contactType: "phone", contactValue: "1234" },
    { contactType: "phone", contactValue: "1".repeat(16) },
    { completed: true },
    { revision: 50 },
  ]) {
    const res = await call({ method: "POST", body: { ...valid, ...patch } });
    assert.equal(res.status, 422, JSON.stringify(Object.keys(patch)));
    assert.equal(res.body.error, "validation");
  }
  assert.equal(
    (await call({ path: me, method: "GET" })).body.profile.revision,
    0
  );
  assert.equal(
    (await call({ body: { contactType: "wechat", contactValue: "a" } })).status,
    200
  ); // incomplete is a draft
  const res = await call({
    method: "POST",
    body: { ...valid, roles: ["other"], otherRole: "社区志愿者" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.profile.otherRole, "社区志愿者");
  assert.equal(res.body.profile.school, "");
});
test("same-origin JSON only, small bodies, and never echo invalid contacts", async (t) => {
  const call = await fresh(t);
  assert.equal(
    (await call({ body: valid, headers: { Origin: "https://different.test" } }))
      .status,
    403
  );
  assert.equal(
    (await call({ body: valid, headers: { Origin: "null" } })).status,
    403
  );
  assert.equal(
    (await call({ body: valid, headers: { Origin: "" } })).status,
    403
  );
  assert.equal(
    (await call({ body: valid, headers: { "Content-Type": "text/plain" } }))
      .status,
    415
  );
  assert.equal((await call({ raw: "{" })).status, 400);
  assert.equal(
    (await call({ raw: JSON.stringify({ introduction: "a".repeat(18000) }) }))
      .status,
    413
  );
  assert.equal((await call({ method: "GET" })).status, 405);
  assert.equal((await call({ body: "not an object" })).status, 422);
  const bad = "synthetic private chars 123";
  const res = await call({
    method: "POST",
    body: { ...valid, contactValue: bad },
  });
  assert.equal(res.status, 422);
  assert.equal(JSON.stringify(res.body).includes(bad), false);
});
test("revision preconditions prevent two tabs from clobbering pending drafts", async (t) => {
  const call = await fresh(t);
  const racing = await Promise.all(
    [1, 2].map((n) =>
      call({
        body: { nickname: "并发" + n },
        headers: { "If-Match": '"0"', "X-Profile-Owner": a.id },
      })
    )
  );
  assert.deepEqual(racing.map((r) => r.status).sort(), [200, 409]);
  const saved = racing.find((r) => r.status === 200).body.profile,
    stale = racing.find((r) => r.status === 409);
  assert.equal(stale.body.error, "stale_profile");
  assert.equal(stale.body.profile.nickname, saved.nickname);
  assert.equal(saved.revision, 1);
  assert.equal(
    (
      await call({
        body: { nickname: "冲突" },
        headers: { "If-Match": "broken" },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await call({
        method: "POST",
        body: valid,
        headers: { "If-Match": '"1"' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await call({
        body: { nickname: "不能降级" },
        headers: { "If-Match": '"1"' },
      })
    ).body.error,
    "already_completed"
  );
});

test("first completion, including a resumed draft, grants only membership once; legacy records and explicit decisions survive", async (t) => {
  const db = await dbFor(":memory:");
  t.after(() => db.close());
  const call = await service(db);
  const review = (id) => db.prepare(
    "SELECT status,revision,reviewed_by FROM admin_member_reviews WHERE user_id=?"
  ).get(id);
  const audit = () => db.prepare("SELECT actor_id,action,target,changes_json FROM admin_audit").all();

  await call({ body: { nickname: "草稿" } });
  assert.equal((await call({ method: "POST", body: {} })).status, 422);
  assert.equal(await review(a.id), undefined);
  assert.deepEqual(await audit(), []);

  const race = await Promise.all([1, 2].map(() => call({ method: "POST", body: valid })));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  assert.equal(race.find((r) => r.status === 200).body.user.admin, undefined);
  assert.deepEqual({ ...await review(a.id) }, { status: "approved", revision: 1, reviewed_by: "system:onboarding" });
  assert.deepEqual((await audit()).map((r) => ({...r})), [{
    actor_id: "system:onboarding", action: "member_auto_approved", target: a.id, changes_json: '{"to":"approved"}',
  }]);
  assert.equal((await db.prepare("SELECT role FROM auth_users WHERE id=?").get(a.id)).role, "member");
  assert.equal(await review(b.id), undefined);

  const legacy = { id: "legacy" };
  await db.prepare("INSERT INTO auth_users(id) VALUES(?)").run(legacy.id);
  await db.prepare("INSERT INTO private_member_profiles VALUES (?,?,1,?,?)")
    .run(legacy.id, JSON.stringify(valid), "2026-01-01", "2026-01-01");
  assert.equal((await call({ user: legacy, method: "POST", body: valid })).body.error, "already_completed");
  assert.equal(await review(legacy.id), undefined); // historic missing review continues to mean pending

  for (const status of ["pending", "rejected", "approved"]) {
    const user = { id: "explicit-" + status };
    await db.prepare("INSERT INTO auth_users(id) VALUES(?)").run(user.id);
    await db.prepare("INSERT INTO admin_member_reviews VALUES(?,?,3,'moderator','2026-01-01')").run(user.id, status);
    assert.equal((await call({ user, method: "POST", body: valid })).status, 200);
    assert.equal((await call({ user, method: "POST", body: valid })).status, 409);
    assert.deepEqual({ ...await review(user.id) }, {status, revision: 3, reviewed_by: "moderator"});
  }
  assert.equal((await audit()).length, 1);
});

test("an unavailable review audit rolls back completion and leaves the saved draft retryable", async (t) => {
  const db = await dbFor(":memory:");
  t.after(() => db.close());
  const call = await service(db);
  await call({body:{ nickname: "草稿" }});
  await db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT,'synthetic audit outage'); END;");
  await assert.rejects(call({method:"POST",body:valid}), /synthetic audit outage/);
  const draft = (await call({path: me, method:"GET"})).body.profile;
  assert.equal(draft.completed, false);
  assert.equal(draft.nickname, "草稿");
  assert.equal(draft.revision, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM admin_member_reviews").get()).n, 0);
  await db.exec("DROP TRIGGER fail_audit");
  assert.equal((await call({method:"POST",body:valid})).status,200);
});
