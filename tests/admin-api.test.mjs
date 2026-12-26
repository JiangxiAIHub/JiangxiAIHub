import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { openDatabase } from "../apps/api/src/db.mjs";
import { createAuth } from "../apps/api/src/auth/index.mjs";
import { createProfile } from "../apps/api/src/profile/index.mjs";
import {
  createContent,
  collectAssets,
} from "../apps/api/src/content/index.mjs";
import { fileURLToPath } from "node:url";
import { createAdmin } from "../apps/api/src/admin/index.mjs";

const origin = "https://community.example.invalid";
const admin = {
  id: "fixture-admin",
  email: "admin@example.invalid",
  displayName: "审核员",
  role: "admin",
};
const member = {
  id: "fixture-member",
  email: "member@example.invalid",
  role: "member",
};
const draft = { id: "fixture-draft", email: "draft@example.invalid" };
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xr1sAAAAASUVORK5CYII=",
  "base64"
);
const fixture = async (
  t,
  extraEnv = {},
  fetchImpl = async () => {
    throw Error("No live network in fixture");
  }
) => {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  const env = { PUBLIC_ORIGIN: origin, ...extraEnv };
  await createAuth({ db, env });
  const profiles = await createProfile({ db, env });
  const publicContent = await createContent({ db, env }),
    service = await createAdmin({ db, env, fetchImpl });
  async function call(
    path,
    method = "GET",
    data,
    revision = null,
    user = admin,
    headers = {}
  ) {
    const res = await service.route(
      new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          "If-Match": '"' + (revision ?? "uninitialized") + '"',
          "X-Profile-Owner": user?.id ?? "",
          ...headers,
        },
        ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
      }),
      user
    );
    assert.match(res.headers.get("Cache-Control"), /private, no-store/);
    return { status: res.status, body: await res.json() };
  }
  const pub = async (path) => {
    const r = await publicContent.route(
      new Request(origin + "/api/public/pages/" + encodeURIComponent(path))
    );
    return { status: r.status, body: await r.json() };
  };
  const seed = async () => {
    const input = { seed: true, mode: "local" };
    const pre = await call("/api/admin/content/import/preview", "POST", input);
    assert.equal(pre.status, 200);
    assert.equal((await pub("home")).status, 503);
    const r = await call("/api/admin/content/import/commit", "POST", {
      ...input,
      previewDigest: pre.body.previewDigest,
      confirm: true,
    });
    assert.equal(r.status, 200);
    return r.body;
  };
  return { db, profiles, call, pub, seed };
};
test("admin is the database role on a verified account only; unsafe methods require CSRF, owner, revision", async (t) => {
  const { call, seed } = await fixture(t, { ADMIN_EMAILS: member.email });
  // A deployment variable no longer confers admin, and an email alone is not a role.
  assert.equal(
    (await call("/api/admin/session", "GET", undefined, null, member)).status,
    403
  );
  assert.equal(
    (
      await call("/api/admin/session", "GET", undefined, null, {
        ...admin,
        role: "member",
      })
    ).status,
    403
  );
  assert.equal(
    (
      await call("/api/admin/session", "GET", undefined, null, {
        id: "no-email-admin",
        role: "admin",
      })
    ).status,
    403
  );
  assert.equal(
    (await call("/api/admin/session", "GET", undefined, null, null)).status,
    401
  );
  assert.equal(
    (await call("/api/admin/content", "GET", undefined, null, member)).status,
    403
  );
  assert.equal(
    (
      await call("/api/admin/session", "GET", undefined, null, {
        id: "unverified",
        displayName: admin.email,
      })
    ).status,
    403
  );
  assert.equal((await call("/api/admin/session")).body.admin, true);
  const base = await seed();
  const input = {
    type: "page",
    action: "update",
    pageSlug: "home",
    value: { title: "测试公开标题" },
  };
  assert.equal(
    (
      await call(
        "/api/admin/content/mutate",
        "POST",
        input,
        base.revision,
        member
      )
    ).status,
    403
  );
  assert.equal(
    (
      await call(
        "/api/admin/content/mutate",
        "POST",
        input,
        base.revision,
        admin,
        { Origin: "https://other.example.invalid" }
      )
    ).status,
    403
  );
  assert.equal(
    (
      await call(
        "/api/admin/content/mutate",
        "POST",
        input,
        base.revision,
        admin,
        { "X-Profile-Owner": "different" }
      )
    ).body.error,
    "account_changed"
  );
  assert.equal(
    (
      await call(
        "/api/admin/content/mutate",
        "POST",
        input,
        base.revision,
        admin,
        { "If-Match": "" }
      )
    ).status,
    428
  );
  assert.equal(
    (await call("/api/admin/content/mutate", "POST", input, "stale")).status,
    409
  );
});
test("seed preview writes nothing, confirm digest, idempotent import; all normalized records readable", async (t) => {
  const { db, pub, call, seed } = await fixture(t);
  const data = await seed();
  assert.deepEqual(data.counts, {
    pages: 17,
    sections: 72,
    entries: 249,
    assets: 49,
    remoteAssets: 0,
    localAssets: 8,
  });
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM editorial_entries").get()).n,
    249
  );
  for (const p of data.manifest.pages)
    assert.deepEqual((await pub(p.slug)).body.page, p);
  const input = { seed: true, mode: "local" };
  const pre = await call(
    "/api/admin/content/import/preview",
    "POST",
    input,
    data.revision
  );
  assert.equal(pre.body.unchanged, true);
  assert.equal(
    (
      await call(
        "/api/admin/content/import/commit",
        "POST",
        { ...input, confirm: true, previewDigest: "bad" },
        data.revision
      )
    ).status,
    409
  );
  const repeated = await call(
    "/api/admin/content/import/commit",
    "POST",
    { ...input, confirm: true, previewDigest: pre.body.previewDigest },
    data.revision
  );
  assert.equal(repeated.body.revision, data.revision);
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM admin_audit").get()).n,
    1
  );
});
test("editorial create/update/move/delete; concurrency and explicit delete confirmation", async (t) => {
  const { db, pub, call, seed } = await fixture(t);
  let state = await seed();
  const section = {
    kind: "page-section",
    key: "test-section",
    entries: [
      {
        kind: "rich-block",
        key: "root",
        node: { tag: "section", attrs: {}, children: [] },
      },
    ],
  };
  const page = {
    slug: "events/test-editor",
    title: "Fixture event",
    mainAttrs: {},
    sections: [section],
  };
  const mutate = async (input) => {
    const r = await call(
      "/api/admin/content/mutate",
      "POST",
      input,
      state.revision
    );
    if (r.status === 200) state = r.body;
    return r;
  };
  assert.equal(
    (await mutate({ type: "page", action: "create", value: page })).status,
    200
  );
  assert.equal((await pub(page.slug)).status, 200);
  for (const key of ["first", "second"])
    assert.equal(
      (
        await mutate({
          type: "entry",
          action: "create",
          pageSlug: page.slug,
          sectionKey: section.key,
          value: {
            key,
            kind: "faq",
            title: key,
            node: { tag: "p", attrs: {}, children: [key] },
          },
        })
      ).status,
      200
    );
  const move = {
    type: "entry",
    action: "move",
    pageSlug: page.slug,
    sectionKey: section.key,
    entryKey: "second",
    position: 1,
  };
  assert.equal((await mutate(move)).status, 200);
  const moved = (await pub(page.slug)).body.page.sections[0].entries;
  assert.deepEqual(moved[0].node.children, [
    { ref: "second" },
    { ref: "first" },
  ]);
  const invalid = structuredClone(state.manifest);
  invalid.pages[0].sections[0].entries[0].node = {
    tag: "script",
    attrs: {},
    children: [],
  };
  assert.equal(
    (
      await call(
        "/api/admin/content",
        "PUT",
        { manifest: invalid },
        state.revision
      )
    ).status,
    422
  );
  const edit = {
    type: "page",
    action: "update",
    pageSlug: page.slug,
    value: { title: "New title" },
  };
  const racing = await Promise.all([
    call("/api/admin/content/mutate", "POST", edit, state.revision),
    call(
      "/api/admin/content/mutate",
      "POST",
      { ...edit, value: { title: "Distinct" } },
      state.revision
    ),
  ]);
  assert.deepEqual(racing.map((r) => r.status).sort(), [200, 409]);
  state = racing.find((r) => r.status === 200).body;
  const del = {
    type: "entry",
    action: "delete",
    pageSlug: page.slug,
    sectionKey: section.key,
    entryKey: "first",
  };
  assert.equal((await mutate(del)).body.error, "delete_confirmation_required");
  assert.equal((await mutate({ ...del, confirmDeletes: true })).status, 200);
  assert.deepEqual(
    (await pub(page.slug)).body.page.sections[0].entries[0].node.children,
    [{ ref: "second" }]
  );
  assert.equal(
    (
      await mutate({
        type: "page",
        action: "delete",
        pageSlug: page.slug,
        confirmDeletes: true,
      })
    ).status,
    200
  );
  assert.equal((await pub(page.slug)).status, 404);
  assert.equal(
    (
      await mutate({
        type: "page",
        action: "delete",
        pageSlug: "home",
        confirmDeletes: true,
      })
    ).status,
    422
  );
  const audit = (await call("/api/admin/audit")).body.items;
  assert.ok(audit.length >= 6);
  assert.ok(
    audit.every(
      (a) =>
        !JSON.stringify(a).includes("Fixture event") &&
        !JSON.stringify(a).includes(admin.email)
    )
  );
});
test("asset ID verified only on fixed public D1V path; no SSRF, stale/deletion/replacement protections", async (t) => {
  let requests = 0;
  const { call, seed } = await fixture(t, {}, async (url, init) => {
    requests++;
    assert.equal(url, "https://storage.d1v.ai/public/files/fake-image");
    assert.equal(init.redirect, "manual");
    assert.equal(init.credentials, "omit");
    return new Response(png, { headers: { "Content-Type": "image/png" } });
  });
  let base = await seed();
  const attach = {
    type: "asset",
    action: "create",
    path: "/img/test.png",
    value: { fileId: "fake-image" },
  };
  let r = await call(
    "/api/admin/content/mutate",
    "POST",
    { ...attach, value: { fileId: "https://evil.invalid" } },
    base.revision
  );
  assert.equal(r.status, 422);
  assert.equal(requests, 0);
  r = await call("/api/admin/content/mutate", "POST", attach, base.revision);
  assert.equal(r.status, 200);
  assert.equal(requests, 1);
  base = r.body;
  const added = base.assets.find((a) => a.path === "/img/test.png");
  assert.equal(added.sha256, createHash("sha256").update(png).digest("hex"));
  assert.equal(added.size, png.length);
  r = await call(
    "/api/admin/content/mutate",
    "POST",
    { ...attach, action: "update" },
    base.revision
  );
  assert.equal(r.status, 409);
  assert.equal(requests, 1);
  const del = {
    type: "asset",
    action: "delete",
    path: "/img/test.png",
    confirmDeletes: true,
  };
  r = await call("/api/admin/content/mutate", "POST", del, base.revision);
  assert.equal(r.status, 200);
  assert.equal(requests, 1);
  r = await call(
    "/api/admin/content/mutate",
    "POST",
    { ...del, path: "/favicon.svg" },
    r.body.revision
  );
  assert.equal(r.status, 409);
});
test("member review admin-only, private incomplete contact redacted; revisions and confirmation", async (t) => {
  const { call, db } = await fixture(t);
  const form = {
    nickname: "测试成员",
    contactType: "phone",
    contactValue: "+819000000000",
    hometown: "南昌",
    roles: ["developer"],
    school: "",
    otherRole: "",
    introduction: "认识同行",
  };
  for (const u of [member, draft]) {
    await db
      .prepare("INSERT INTO auth_users(id,email) VALUES(?,?)")
      .run(u.id, u.email);
    await db
      .prepare(
        "INSERT INTO private_member_profiles(user_id,draft_json,revision,completed_at,updated_at) VALUES(?,?,?,?,?)"
      )
      .run(
        u.id,
        JSON.stringify(form),
        1,
        u === member ? "2026-01-01" : null,
        "2026-01-01"
      );
  }
  assert.equal(
    (await call("/api/admin/members", "GET", undefined, null, member)).status,
    403
  );
  const list = (await call("/api/admin/members")).body.members;
  assert.equal(
    list.find((x) => x.id === member.id).profile.contactValue,
    form.contactValue
  );
  assert.equal(list.find((x) => x.id === draft.id).profile.contactValue, "");
  assert.ok(list.every((x) => !Object.hasOwn(x, "email")));
  const path = "/api/admin/members/" + member.id;
  assert.equal(
    (await call(path, "PATCH", { status: "approved", confirm: false }, "0"))
      .status,
    422
  );
  assert.equal(
    (
      await call(
        "/api/admin/members/" + draft.id,
        "PATCH",
        { status: "approved", confirm: true },
        "0"
      )
    ).status,
    409
  );
  const ok = await call(
    path,
    "PATCH",
    { status: "approved", confirm: true },
    "0"
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.body.member.status, "approved");
  assert.equal(ok.body.member.reviewRevision, 1);
  assert.equal(
    (await call(path, "PATCH", { status: "rejected", confirm: true }, "0"))
      .status,
    409
  );
  const audit = (await call("/api/admin/audit")).body.items;
  assert.equal(audit.length, 1);
  assert.ok(!JSON.stringify(audit).includes(form.contactValue));
});
test("strict production storage gate never falls back locally or trusts pasted media map", async (t) => {
  const { call } = await fixture(t, {
    REQUIRE_D1V_STORAGE: "1",
    D1V_MEDIA_MAP: "/nonexistent/synthetic-map.json",
  });
  assert.equal(
    (
      await call("/api/admin/content/import/preview", "POST", {
        seed: true,
        mode: "local",
      })
    ).body.error,
    "media_mapping_required"
  );
  assert.equal(
    (
      await call("/api/admin/content/import/preview", "POST", {
        seed: true,
        mode: "d1v",
      })
    ).body.error,
    "media_mapping_required"
  );
  assert.equal(
    (
      await call("/api/admin/content/import/preview", "POST", {
        seed: true,
        mediaMap: { assets: [] },
      })
    ).status,
    422
  );
  assert.equal((await call("/api/admin/content")).body.revision, null);
});

test("serverless dev may import a trusted verified map from server-only env, never client input", async (t) => {
  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const inventory = await collectAssets({ rootDir });
  // Brand assets stay local; an operator map generated earlier may still list
  // them and the trusted server-side seed path drops those rows.
  const assets = inventory.map((a) => ({
    ...a,
    mediaType: a.mime,
    fileId: "fixture-" + a.sha256,
    url: "https://storage.d1v.ai/public/files/fixture-" + a.sha256,
  }));
  const { call } = await fixture(t, {
    REQUIRE_D1V_STORAGE: "1",
    EDITORIAL_MEDIA_MAP_JSON: JSON.stringify({ version: 1, assets }),
  });
  const pre = await call("/api/admin/content/import/preview", "POST", {
    seed: true,
    mode: "d1v",
  });
  assert.equal(pre.status, 200);
  assert.equal(pre.body.counts.remoteAssets, 41);
  assert.equal(pre.body.counts.localAssets, 8);
  assert.equal((await call("/api/admin/content")).body.revision, null);
  const commit = await call("/api/admin/content/import/commit", "POST", {
    seed: true,
    mode: "d1v",
    confirm: true,
    previewDigest: pre.body.previewDigest,
  });
  assert.equal(commit.status, 200);
  assert.equal(commit.body.counts.remoteAssets, 41);
  const again = await call(
    "/api/admin/content/import/preview",
    "POST",
    { seed: true, mode: "d1v" },
    commit.body.revision
  );
  assert.equal(again.body.unchanged, true);
});

test("admins manage the database role: grant existing verified accounts, revoke, never remove the last admin", async (t) => {
  const { db, call } = await fixture(t);
  const other = { id: "fixture-other", email: "other@example.invalid" };
  await db
    .prepare("INSERT INTO auth_users(id,email,role) VALUES(?,?,'admin')")
    .run(admin.id, admin.email);
  await db
    .prepare("INSERT INTO auth_users(id,email) VALUES(?,?)")
    .run(other.id, other.email);
  await db
    .prepare("INSERT INTO auth_users(id,email) VALUES(?,NULL)")
    .run("fixture-no-email");
  const list = await call("/api/admin/admins");
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.admins.map((a) => a.email),
    [admin.email]
  );
  assert.equal(
    (await call("/api/admin/admins", "GET", undefined, null, member)).status,
    403
  );
  assert.equal(
    (
      await call(
        "/api/admin/admins",
        "POST",
        { email: other.email, confirm: true },
        null,
        member
      )
    ).status,
    403
  );
  assert.equal(
    (await call("/api/admin/admins", "POST", { email: other.email })).status,
    422,
    "explicit confirmation required"
  );
  assert.equal(
    (
      await call("/api/admin/admins", "POST", {
        email: "nobody@example.invalid",
        confirm: true,
      })
    ).body.error,
    "user_not_found",
    "console never creates accounts"
  );
  assert.equal(
    (
      await call("/api/admin/admins/fixture-no-email", "PATCH", {
        role: "admin",
        confirm: true,
      })
    ).body.error,
    "verified_email_required"
  );
  const granted = await call("/api/admin/admins", "POST", {
    email: " Other@Example.invalid ",
    confirm: true,
  });
  assert.equal(granted.status, 200);
  assert.equal(granted.body.changed, true);
  assert.deepEqual(
    granted.body.admins.map((a) => a.email).sort(),
    [admin.email, other.email].sort()
  );
  const revoked = await call("/api/admin/admins/" + other.id, "PATCH", {
    role: "member",
    confirm: true,
  });
  assert.equal(revoked.status, 200);
  assert.deepEqual(
    revoked.body.admins.map((a) => a.email),
    [admin.email]
  );
  const last = await call("/api/admin/admins/" + admin.id, "PATCH", {
    role: "member",
    confirm: true,
  });
  assert.equal(last.status, 409);
  assert.equal(last.body.error, "last_admin");
  const audit = await call("/api/admin/audit");
  assert.ok(audit.body.items.some((e) => e.action === "admin_grant"));
  assert.ok(audit.body.items.some((e) => e.action === "admin_revoke"));
});

test("asset verification follows only D1V's single redirect to a signed R2 object", async (t) => {
  const seen = [];
  let target =
    "https://acct.r2.cloudflarestorage.com/bucket/x.png?X-Amz-Signature=abc";
  const { call, seed } = await fixture(t, {}, async (url, init) => {
    seen.push([url, init.redirect, init.headers?.Accept]);
    if (url.startsWith("https://storage.d1v.ai/"))
      return new Response(null, { status: 302, headers: { Location: target } });
    return new Response(png, { headers: { "Content-Type": "image/png" } });
  });
  let base = await seed();
  const attach = {
    type: "asset",
    action: "create",
    path: "/img/test.png",
    value: { fileId: "fake-image" },
  };
  let r = await call(
    "/api/admin/content/mutate",
    "POST",
    attach,
    base.revision
  );
  assert.equal(r.status, 200);
  assert.deepEqual(
    seen.map((s) => s[1]),
    ["manual", "error"]
  );
  assert.equal(seen[1][0], target);
  assert.equal(seen[1][2], undefined, "no extra headers on the signed URL");
  seen.length = 0;
  target = "https://evil.example/x.png";
  r = await call(
    "/api/admin/content/mutate",
    "POST",
    { ...attach, path: "/img/test2.png" },
    r.body.revision
  );
  assert.equal(r.status, 422);
  assert.equal(seen.length, 1, "a redirect to any other host is never fetched");
});

test("community upgrade uses the editor snapshot, refuses uninitialized or mixed inputs, and validates preview before commit", async t => {
  const {call,seed,db}=await fixture(t);
  const body={mode:"community-hub-v2"};
  const base="/api/admin/content/import/";
  assert.equal((await call(base+"preview","POST",body)).status,409);
  const initial=await seed();
  assert.equal((await call(base+"preview","POST",{...body,manifest:initial.manifest},initial.revision)).status,422);
  const preview=await call(base+"preview","POST",body,initial.revision);
  assert.equal(preview.status,200);assert.equal(preview.body.unchanged,true);
  assert.equal((await call(base+"commit","POST",{...body,confirm:true,previewDigest:"incorrect"},initial.revision)).status,409);
  const applied=await call(base+"commit","POST",{...body,confirm:true,previewDigest:preview.body.previewDigest},initial.revision);
  assert.equal(applied.status,200);assert.deepEqual(applied.body.assets,initial.assets);
  // Simulate a newly written personal reference, not one from the old seed.
  await db.prepare("UPDATE editorial_pages SET title=? WHERE slug=?").run("莫西的新活动","changelog");
  const conflict=await call(base+"preview","POST",body,initial.revision);
  assert.equal(conflict.status,409);assert.equal(conflict.body.error,"community_migration_conflict");
  assert.ok(conflict.body.paths.some(p=>p.includes("changelog")));
});
