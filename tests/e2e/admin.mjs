import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { request } from "playwright";
import { expect as baseExpect } from "playwright/test";

// Slower CI and cloud workspaces need more than the 5s default to hydrate.
const expect = baseExpect.configure({
  timeout: Number(process.env.E2E_EXPECT_TIMEOUT) || 15000,
});

export const adminEmail = "admin@example.test";
const ordinaryEmail = "admin-ordinary-member@example.test";
const privateContact = "qa_only_member_42";
const privateIntro = "合成管理员验收：仅审核者可见的入会内容。";
const adminPath = "/api/admin";
const exactHeaders = (base, owner, rev) => ({
  Origin: base,
  "Content-Type": "application/json",
  "X-Profile-Owner": owner,
  "If-Match": '"' + rev + '"',
});

async function body(res, status, purpose) {
  assert.equal(res.status(), status, purpose || res.url());
  assert.match(
    res.headers()["cache-control"] || "",
    /no-store/,
    "Private responses must not be cached"
  );
  return res.json();
}
async function signEmail(ctx, base, mock, email) {
  const options = {
    headers: { Origin: base, "Content-Type": "application/json" },
    data: { email },
  };
  const sent = await ctx.post("/api/auth/email/request", options);
  assert.equal(sent.status(), 202);
  assert.ok(mock.mail.has(email), "Only simulated delivery");
  const res = await ctx.post("/api/auth/email/verify", {
    ...options,
    data: { email, code: mock.mail.get(email) },
  });
  assert.equal(res.status(), 200);
  return (await ctx.get("/api/me")).json();
}
async function signD1v(ctx, base, mock, subject, verified) {
  const start = await ctx.get("/api/auth/d1v/start?returnTo=%2Fadmin");
  assert.equal(start.status(), 303);
  const back = mock.authorize(start.headers().location, base, subject, {
    email: adminEmail,
    verified,
  });
  const result = await ctx.get(back);
  assert.equal(result.status(), 303);
  return (await ctx.get("/api/me")).json();
}
function context(base) {
  return request.newContext({ baseURL: base, maxRedirects: 0 });
}

const endpoints = [
  ["GET", adminPath + "/session"],
  ["GET", adminPath + "/me"],
  ["GET", adminPath + "/content"],
  ["GET", adminPath + "/members"],
  ["GET", adminPath + "/assets"],
  ["GET", adminPath + "/audit"],
  ["POST", adminPath + "/import/preview"],
  ["POST", adminPath + "/import/commit"],
  ["POST", adminPath + "/import/apply"],
  ["GET", adminPath + "/members/test-member-id"],
  ["PATCH", adminPath + "/members/test-member-id"],
  ["PUT", adminPath + "/content"],
  ["POST", adminPath + "/content/mutate"],
  ["POST", adminPath + "/content/import/preview"],
  ["POST", adminPath + "/content/import/commit"],
];
async function deniedAdmin(ctx, base, expected, owner = "claimed-admin-id") {
  for (const [method, path] of endpoints) {
    const res = await ctx.fetch(path, {
      method,
      headers: {
        ...exactHeaders(base, owner, "uninitialized"),
        "X-Admin": "true",
      },
      ...(!["GET", "HEAD"].includes(method)
        ? { data: { seed: true, confirm: true, admin: true } }
        : {}),
    });
    assert.equal(
      res.status(),
      expected,
      method + " " + path + " admin boundary"
    );
    const response = await res.text();
    assert.ok(
      !response.includes(privateContact) && !response.includes(privateIntro),
      "Forbidden response leaks member content"
    );
  }
}

export async function adminBootstrap(base, mock) {
  const anon = await context(base),
    unverified = await context(base),
    admin = await context(base);
  let done = false;
  try {
    // Even empty-site bootstrap must not bypass the role boundary.
    await deniedAdmin(anon, base, 401);
    const anonPage = await anon.get("/admin");
    assert.ok(
      [301, 302, 303, 307, 308].includes(anonPage.status()),
      "Unauthenticated /admin redirects to sign-in"
    );
    const loginLocation = new URL(anonPage.headers().location, base);
    assert.equal(loginLocation.origin, base);
    assert.equal(loginLocation.pathname, "/login");
    assert.equal(loginLocation.searchParams.get("returnTo"), "/admin");
    assert.equal(
      (await anon.get(loginLocation.href)).status(),
      200,
      "Sign-in usable before public content seed"
    );
    const claimed = await signD1v(
      unverified,
      base,
      mock,
      "qa-unverified-admin-email",
      false
    );
    assert.ok(
      !claimed.user?.admin,
      "An unverified provider email must never authorize admin"
    );
    await deniedAdmin(unverified, base, claimed.user ? 403 : 401);
    const login = await signEmail(admin, base, mock, adminEmail);
    assert.equal(
      login.user?.admin,
      true,
      "Verified configured email gets admin role"
    );
    assert.equal(
      login.profile.completed,
      false,
      "Admin bootstrap does not fabricate onboarding"
    );
    const owner = login.user.id;
    await body(await admin.get(adminPath + "/session"), 200);
    const shell = await admin.get("/admin");
    assert.equal(
      shell.status(),
      200,
      "Authorized admin can bootstrap before editorial and onboarding exist"
    );
    assert.ok((await shell.text()).includes("管理"), "Admin SSR shell");
    const state = await body(await admin.get(adminPath + "/content"), 200);
    const rev = state.revision ?? "uninitialized";
    const post = (suffix, data, headers = {}) =>
      admin.post(adminPath + "/content/import/" + suffix, {
        headers: { ...exactHeaders(base, owner, rev), ...headers },
        data,
      });
    // Preview is a real validation-only operation. Invalid preview or stale
    // digest cannot create any visible site.
    assert.equal((await admin.get("/api/public/pages")).status(), 503);
    const badMapping = await post("preview", { seed: true, mode: "d1v" });
    assert.equal(
      badMapping.status(),
      422,
      "An invalid server-side media map cannot bootstrap d1v production mode"
    );
    assert.equal((await admin.get("/api/public/pages")).status(), 503);
    const injection = await post("preview", {
      seed: true,
      mediaMap: { version: 1, assets: [] },
    });
    assert.equal(
      injection.status(),
      422,
      "Browser-supplied media maps cannot declare verified objects"
    );
    const preview = await body(await post("preview", { seed: true }), 200);
    assert.equal(
      typeof preview.previewDigest,
      "string",
      "Preview is bound to immutable input/revision"
    );
    assert.equal((await admin.get("/api/public/pages")).status(), 503);
    const bad = await post("commit", {
      seed: true,
      previewDigest: "0".repeat(64),
      confirm: true,
    });
    assert.ok([409, 422].includes(bad.status()));
    assert.equal((await admin.get("/api/public/pages")).status(), 503);
    const withoutConfirm = await post("commit", {
      seed: true,
      previewDigest: preview.previewDigest,
      confirm: false,
    });
    assert.ok([400, 409, 422].includes(withoutConfirm.status()));
    assert.equal((await admin.get("/api/public/pages")).status(), 503);
    await body(
      await post("commit", {
        seed: true,
        previewDigest: preview.previewDigest,
        confirm: true,
      }),
      200
    );
    assert.equal(
      (await admin.get("/")).status(),
      200,
      "Admin seed transaction publishes real SSR data"
    );
    const seeded = await body(await admin.get(adminPath + "/content"), 200);
    assert.equal(seeded.manifest.pages.length, 17);
    assert.equal(seeded.assets.length, 49);
    // Valid repeat is a fresh preview against the newly published revision.
    const h = exactHeaders(base, owner, seeded.revision);
    const repeat = await body(
      await admin.post(adminPath + "/content/import/preview", {
        headers: h,
        data: { seed: true },
      }),
      200
    );
    await body(
      await admin.post(adminPath + "/content/import/commit", {
        headers: h,
        data: {
          seed: true,
          previewDigest: repeat.previewDigest,
          confirm: true,
        },
      }),
      200
    );
    const after = await body(await admin.get(adminPath + "/content"), 200);
    assert.equal(after.revision, seeded.revision);
    assert.deepEqual(after.manifest, seeded.manifest);
    assert.deepEqual(after.assets, seeded.assets);
    console.log(
      "PASS admin bootstrap: unauth/claimed-unverified denied, verified email administrator, sign-in+admin accessible before seed, read-only preview, invalid/missing-confirmation commit no DB write, real import + idempotent repeat"
    );
    done = true;
    return { admin, owner, seeded };
  } finally {
    await anon.dispose();
    await unverified.dispose();
    if (!done) await admin.dispose();
  }
}

export async function adminHTTP(base, mock, bootstrap, resetAdmin) {
  const { admin, owner } = bootstrap;
  const ordinary = await context(base);
  try {
    const basic = await signEmail(ordinary, base, mock, ordinaryEmail);
    assert.ok(basic.user && !basic.user.admin);
    const uid = basic.user.id;
    // An ordinary profile does not grant an admin role by submitting fields.
    const spoof = await ordinary.post("/api/me/onboarding", {
      headers: { Origin: base },
      data: { admin: true, email: adminEmail },
    });
    assert.equal(spoof.status(), 422);
    await deniedAdmin(ordinary, base, 403, owner);
    const denyPage = await ordinary.get("/admin");
    assert.equal(denyPage.status(), 403);
    assert.ok(!(await denyPage.text()).includes(privateContact));
    const draft = await ordinary.patch("/api/me/onboarding", {
      headers: { Origin: base },
      data: {
        nickname: "独立验收合成成员",
        contactType: "wechat",
        contactValue: privateContact,
        introduction: privateIntro,
      },
    });
    assert.equal(draft.status(), 200);
    const masked = (
      await body(await admin.get(adminPath + "/members/" + uid), 200)
    ).member;
    assert.equal(masked.status, "incomplete");
    assert.equal(masked.profile.contactValue, "");
    assert.equal(masked.profile.introduction, "");
    assert.equal(
      (
        await admin.patch(adminPath + "/members/" + uid, {
          headers: exactHeaders(base, owner, masked.reviewRevision),
          data: { status: "approved", confirm: true },
        })
      ).status(),
      409
    );
    const completed = await ordinary.post("/api/me/onboarding", {
      headers: { Origin: base },
      data: {
        nickname: "独立验收合成成员",
        contactType: "wechat",
        contactValue: privateContact,
        hometown: "宜春",
        roles: ["developer"],
        introduction: privateIntro,
      },
    });
    assert.equal(completed.status(), 200);
    assert.equal((await completed.json()).profile.completed, true);
    // Reviewer-only list/detail reads and explicit revision-checked decision.
    const roster = await body(await admin.get(adminPath + "/members"), 200);
    assert.ok(
      JSON.stringify(roster).includes(uid),
      "Member is represented in admin roster"
    );
    const row = await body(await admin.get(adminPath + "/members/" + uid), 200);
    assert.equal(row.member.profile.contactValue, privateContact);
    assert.equal(row.member.profile.introduction, privateIntro);
    assert.equal(row.member.status, "approved");
    assert.equal(row.member.reviewRevision, 1);
    const changeStatus = (
      status,
      confirm = true,
      revision = row.member.reviewRevision,
      origin = base
    ) =>
      admin.patch(adminPath + "/members/" + uid, {
        headers: { ...exactHeaders(base, owner, revision), Origin: origin },
        data: { status, confirm },
      });
    assert.equal(
      (
        await changeStatus(
          "approved",
          true,
          row.member.reviewRevision,
          "http://other.invalid"
        )
      ).status(),
      403
    );
    assert.ok(
      [400, 409, 422].includes((await changeStatus("approved", false)).status())
    );
    const paused = await body(await changeStatus("pending"), 200);
    assert.equal(paused.member.status, "pending");
    const verified = await body(await changeStatus("approved", true, paused.member.reviewRevision), 200);
    assert.equal(verified.member.status, "approved");
    assert.equal(
      (await changeStatus("rejected")).status(),
      409,
      "Stale review revision cannot alter decision"
    );
    assert.equal(
      (await body(await admin.get(adminPath + "/members/" + uid), 200)).member
        .status,
      "approved"
    );
    for (const path of [
      "/",
      "/talents",
      "/api/public/pages",
      "/api/public/pages/talents",
      "/api/public/assets",
    ]) {
      const text = await (await fetch(base + path)).text();
      assert.ok(
        !text.includes(privateContact) &&
          !text.includes(privateIntro) &&
          !text.includes(uid),
        "Private roster leaked into public route " + path
      );
    }
    // Editorial CRUD is exercised in a real separate DB, and restored through
    // exactly the same API, rather than directly altering data behind the UI.
    const original = await body(await admin.get(adminPath + "/content"), 200);
    let current = original;
    const getFresh = async () =>
      body(await admin.get(adminPath + "/content"), 200);
    const replace = async (manifest, opts = {}) =>
      admin.put(adminPath + "/content", {
        headers: exactHeaders(base, owner, opts.revision ?? current.revision),
        data: {
          manifest,
          ...(opts.confirmDeletes ? { confirmDeletes: true } : {}),
        },
      });
    const mutate = async (data, rev = current.revision) =>
      admin.post(adminPath + "/content/mutate", {
        headers: exactHeaders(base, owner, rev),
        data,
      });
    try {
      const freshPage = {
        slug: "qa-editorial-test",
        title: "验收新增页面",
        description: "合成验收内容",
        meta: [{ title: "验收新增页面" }],
        mainAttrs: { id: "main-content" },
        sections: [
          {
            key: "qa-root",
            kind: "page-section",
            entries: [
              {
                key: "root",
                kind: "rich-block",
                node: {
                  tag: "div",
                  attrs: {},
                  children: [
                    { tag: "h1", attrs: {}, children: ["验收新增页面"] },
                  ],
                },
              },
            ],
          },
        ],
      };
      await body(
        await mutate({ type: "page", action: "create", value: freshPage }),
        200
      );
      current = await getFresh();
      assert.ok(current.manifest.pages.some((p) => p.slug === freshPage.slug));
      assert.equal(
        (await admin.get("/api/public/pages/" + freshPage.slug)).status(),
        200
      );
      const newRevision = current.revision;
      assert.equal(
        (
          await mutate(
            {
              type: "page",
              action: "update",
              pageSlug: freshPage.slug,
              value: { title: "旧版不应写入" },
            },
            original.revision
          )
        ).status(),
        409
      );
      await body(
        await mutate({
          type: "page",
          action: "update",
          pageSlug: freshPage.slug,
          value: { title: "验收已更新页面" },
        }),
        200
      );
      current = await getFresh();
      assert.equal(
        current.manifest.pages.find((p) => p.slug === freshPage.slug).title,
        "验收已更新页面"
      );
      assert.notEqual(current.revision, newRevision);
      const section = {
        key: "qa-second",
        kind: "page-section",
        entries: [
          {
            key: "root",
            kind: "rich-block",
            node: { tag: "p", attrs: {}, children: ["第二个栏目"] },
          },
        ],
      };
      await body(
        await mutate({
          type: "section",
          action: "create",
          pageSlug: freshPage.slug,
          value: section,
        }),
        200
      );
      current = await getFresh();
      await body(
        await mutate({
          type: "section",
          action: "move",
          pageSlug: freshPage.slug,
          sectionKey: section.key,
          position: 0,
        }),
        200
      );
      current = await getFresh();
      assert.equal(
        current.manifest.pages.find((p) => p.slug === freshPage.slug)
          .sections[0].key,
        section.key
      );
      const audit = structuredClone(current.manifest);
      const page = audit.pages.find((p) => p.slug === freshPage.slug);
      // Add an ordered referenced record and update its root in one atomic edit.
      const root = page.sections.find((s) => s.key === "qa-root");
      root.entries[0].node.children.push(
        { ref: "qa-entry-one" },
        { ref: "qa-entry-two" }
      );
      root.entries.push(
        {
          key: "qa-entry-one",
          kind: "rich-block",
          node: { tag: "p", attrs: {}, children: ["第一个验收条目"] },
        },
        {
          key: "qa-entry-two",
          kind: "rich-block",
          node: { tag: "p", attrs: {}, children: ["第二个验收条目"] },
        }
      );
      await body(await replace(audit), 200);
      current = await getFresh();
      await body(
        await mutate({
          type: "entry",
          action: "update",
          pageSlug: freshPage.slug,
          sectionKey: "qa-root",
          entryKey: "qa-entry-one",
          value: {
            node: { tag: "p", attrs: {}, children: ["修改后的验收条目"] },
          },
        }),
        200
      );
      current = await getFresh();
      await body(
        await mutate({
          type: "entry",
          action: "move",
          pageSlug: freshPage.slug,
          sectionKey: "qa-root",
          entryKey: "qa-entry-two",
          position: 1,
        }),
        200
      );
      current = await getFresh();
      assert.equal(
        current.manifest.pages
          .find((p) => p.slug === freshPage.slug)
          .sections.find((s) => s.key === "qa-root").entries[1].key,
        "qa-entry-two"
      );
      const publicPage = await admin.get("/" + freshPage.slug);
      assert.equal(
        publicPage.status(),
        200,
        "New DB-backed editorial page must have a public route"
      );
      const ordered = await publicPage.text();
      assert.ok(
        ordered.includes("修改后的验收条目") &&
          ordered.includes("第二个验收条目")
      );
      assert.ok(
        ordered.indexOf("第二个验收条目") < ordered.indexOf("修改后的验收条目"),
        "Moving sibling entries must change rendered order"
      );
      const response = await admin.get("/api/public/pages/" + freshPage.slug);
      assert.ok((await response.text()).includes("修改后的验收条目"));
      const deleteEntry = {
        type: "entry",
        action: "delete",
        pageSlug: freshPage.slug,
        sectionKey: "qa-root",
        entryKey: "qa-entry-one",
      };
      assert.equal((await mutate(deleteEntry)).status(), 409);
      await body(await mutate({ ...deleteEntry, confirmDeletes: true }), 200);
      current = await getFresh();
      assert.ok(
        !(await (await admin.get("/" + freshPage.slug)).text()).includes(
          "修改后的验收条目"
        ),
        "Deleted rich content/ref no longer renders"
      );
      const deleteSection = {
        type: "section",
        action: "delete",
        pageSlug: freshPage.slug,
        sectionKey: section.key,
      };
      assert.equal((await mutate(deleteSection)).status(), 409);
      await body(await mutate({ ...deleteSection, confirmDeletes: true }), 200);
      current = await getFresh();
      assert.ok(
        !current.manifest.pages
          .find((p) => p.slug === freshPage.slug)
          .sections.some((s) => s.key === section.key)
      );
      assert.equal(
        (
          await mutate({
            type: "page",
            action: "delete",
            pageSlug: freshPage.slug,
          })
        ).status(),
        409,
        "Delete must be explicit"
      );
      await body(
        await mutate({
          type: "page",
          action: "delete",
          pageSlug: freshPage.slug,
          confirmDeletes: true,
        }),
        200
      );
      current = await getFresh();
      assert.equal(
        (await admin.get("/api/public/pages/" + freshPage.slug)).status(),
        404
      );
      assert.equal(
        (await admin.get("/" + freshPage.slug)).status(),
        404,
        "Deleted dynamic page has branded missing route"
      );
      // Every real editorial kind uses the same stored editor contract;
      // verify a representative update for EACH kind, not just a sample page.
      const typed = structuredClone(current.manifest),
        markers = new Map();
      for (const p of typed.pages) {
        for (const section of p.sections) {
          for (const entry of section.entries) {
            if (markers.has(entry.kind)) continue;
            const marker = "QA-kind-" + entry.kind;
            if (entry.kind === "gallery-photo") entry.caption = marker;
            else if (entry.kind === "news-record" && entry.title && entry.url)
              entry.summary = marker;
            else if (entry.node) {
              entry.title = marker;
            } else continue;
            markers.set(entry.kind, {
              slug: p.slug,
              section: section.key,
              key: entry.key,
              marker,
            });
          }
        }
      }
      const expectedKinds = new Set(
        current.manifest.pages.flatMap((p) =>
          p.sections.flatMap((s) => s.entries.map((e) => e.kind))
        )
      );
      assert.deepEqual(
        new Set(markers.keys()),
        expectedKinds,
        "Every real category covered"
      );
      await body(await replace(typed), 200);
      current = await getFresh();
      for (const [kind, m] of markers) {
        const after = current.manifest.pages
          .find((p) => p.slug === m.slug)
          .sections.find((s) => s.key === m.section)
          .entries.find((e) => e.key === m.key);
        const field =
          kind === "gallery-photo"
            ? "caption"
            : kind === "news-record"
            ? "summary"
            : "title";
        assert.equal(
          after[field],
          m.marker,
          "Round-trip typed editorial update for " + kind
        );
      }
      await body(await replace(original.manifest), 200);
      current = await getFresh();
      assert.equal(current.revision, original.revision);
      // Verify remote media bytes using the server's approved-storage readback
      // boundary. No actual d1v storage URL is contacted by this fixture.
      const fileId = "qa-repository-favicon",
        mediaPath = "/img/qa-admin-media.png";
      const bytes = await readFile(
        new URL("../../favicon.png", import.meta.url)
      );
      mock.media.set(fileId, { bytes, mime: "image/png" });
      mock.media.set("qa-invalid-image", {
        bytes: Buffer.from("not-a-png"),
        mime: "image/png",
      });
      const badAsset = await mutate({
        type: "asset",
        action: "create",
        path: mediaPath,
        value: { fileId: "qa-invalid-image" },
      });
      assert.ok(
        [400, 409, 422, 502, 503].includes(badAsset.status()),
        "Bad image readback rejected"
      );
      assert.equal((await getFresh()).revision, current.revision);
      await body(
        await mutate({
          type: "asset",
          action: "create",
          path: mediaPath,
          value: { fileId },
        }),
        200
      );
      current = await getFresh();
      const asset = current.assets.find((a) => a.path === mediaPath);
      assert.equal(
        asset.sha256,
        createHash("sha256").update(bytes).digest("hex")
      );
      assert.equal(asset.size, bytes.length);
      assert.equal(asset.url, "https://storage.d1v.ai/public/files/" + fileId);
      const publicMedia = (await (await admin.get("/api/public/assets")).json())
        .assets;
      assert.equal(
        publicMedia.find((a) => a.path === mediaPath).sha256,
        asset.sha256
      );
      const badReplace = await mutate({
        type: "asset",
        action: "update",
        path: mediaPath,
        value: { fileId: "qa-invalid-image" },
        confirmReplace: true,
      });
      assert.ok([400, 409, 422, 502, 503].includes(badReplace.status()));
      assert.equal((await getFresh()).revision, current.revision);
      assert.equal(
        (
          await mutate({ type: "asset", action: "delete", path: mediaPath })
        ).status(),
        409
      );
      await body(
        await mutate({
          type: "asset",
          action: "delete",
          path: mediaPath,
          confirmDeletes: true,
        }),
        200
      );
      current = await getFresh();
      assert.ok(!current.assets.some((a) => a.path === mediaPath));
      const changed = structuredClone(current.manifest);
      const home = changed.pages.find((p) => p.slug === "home");
      const before = home.title;
      home.title = "QA-ADMIN-SERVER-TITLE-UPDATED";
      const cross = await admin.put(adminPath + "/content", {
        headers: {
          ...exactHeaders(base, owner, current.revision),
          Origin: "http://elsewhere.invalid",
        },
        data: { manifest: changed },
      });
      assert.equal(cross.status(), 403);
      assert.equal(
        (
          await admin.put(adminPath + "/content", {
            headers: exactHeaders(base, "different-owner", current.revision),
            data: { manifest: changed },
          })
        ).status(),
        409
      );
      assert.ok(
        [400, 409, 428].includes(
          (
            await admin.put(adminPath + "/content", {
              headers: { Origin: base },
              data: { manifest: changed },
            })
          ).status()
        )
      );
      const bad = structuredClone(changed);
      bad.pages[0].sections[0].entries[0].node = {
        tag: "script",
        attrs: {},
        children: ["invalid"],
      };
      assert.equal((await replace(bad)).status(), 422);
      assert.equal((await getFresh()).revision, current.revision);
      await body(await replace(changed), 200);
      current = await getFresh();
      assert.match(
        await (await admin.get("/")).text(),
        /<title>QA-ADMIN-SERVER-TITLE-UPDATED<\/title>/
      );
      assert.notEqual(
        current.manifest.pages.find((p) => p.slug === "home").title,
        before
      );
    } finally {
      current = await getFresh();
      await body(
        await replace(original.manifest, { confirmDeletes: true }),
        200
      );
    }
    assert.equal((await getFresh()).revision, original.revision);
    assert.equal(
      (await body(await admin.get(adminPath + "/members/" + uid), 200)).member
        .status,
      "approved",
      "Editorial import does not overwrite member records"
    );
    const audit = await body(await admin.get(adminPath + "/audit"), 200);
    assert.ok(audit.items.some((e) => e.action === "member_review"));
    assert.ok(audit.items.some((e) => e.action === "content_update"));
    assert.ok(
      !JSON.stringify(audit).includes(privateContact) &&
        !JSON.stringify(audit).includes(privateIntro),
      "Audit records metadata, not private form values"
    );
    if (resetAdmin) {
      await resetAdmin("");
      try {
        await deniedAdmin(admin, base, 403, owner);
      } finally {
        await resetAdmin(adminEmail);
      }
      await body(await admin.get(adminPath + "/session"), 200);
    }
    // Verify revocation of the actual session, not merely deletion of client cookies.
    const cookie = (await admin.storageState()).cookies.find((c) =>
      c.name.endsWith("jx_session")
    );
    assert.ok(cookie?.httpOnly);
    await body(
      await admin.post("/api/auth/logout", {
        headers: { Origin: base },
        data: {},
      }),
      200
    );
    assert.equal((await admin.get(adminPath + "/session")).status(), 401);
    const revoked = await context(base);
    try {
      assert.equal(
        (
          await revoked.get(adminPath + "/session", {
            headers: { Cookie: cookie.name + "=" + cookie.value },
          })
        ).status(),
        401
      );
    } finally {
      await revoked.dispose();
    }
    console.log(
      "PASS admin HTTP: all protected endpoints deny ordinary, designated verified role, private member review/change guard, pages/sections/ordered record CRUD, revision/CSRF/owner/deletion gates, actual SSR changes, editorial/member isolation and true session revocation"
    );
  } finally {
    await ordinary.dispose();
    await admin.dispose();
  }
}

export async function adminBrowser(browser, base, mock, guard) {
  const ctx = await browser.newContext({
    colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
    viewport: { width: 1280, height: 800 },
  });
  await guard(ctx);
  try {
    await ctx.route(base + "/api/auth/d1v/start**", async (route) => {
      const issued = await route.fetch({ maxRedirects: 0 });
      const location = mock.authorize(
        issued.headers().location,
        base,
        "qa-browser-admin",
        { email: adminEmail, verified: true }
      );
      await route.fulfill({
        response: issued,
        headers: { ...issued.headers(), location },
      });
    });
    const page = await ctx.newPage(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/login?returnTo=%2Fadmin");
    await page.getByRole("link", { name: /D1V/i }).click();
    await expect(page).toHaveURL(base + "/admin");
    await expect(
      page.getByRole("heading", { name: "成员管理", level: 1 })
    ).toBeVisible();
    assert.ok(
      (await (await ctx.request.get(base + "/api/me")).json()).user.admin
    );
    // Administrators are never blocked by their own optional onboarding; they
    // can open it from the account menu and close it without signing out.
    await page.goto(base + "/");
    const onboarding = page.getByRole("dialog", { name: /完善入会资料/ });
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(onboarding).toHaveCount(0);
    const menu = page.getByRole("button", { name: "账号菜单" });
    await menu.click();
    await page.getByRole("button", { name: "完善入会资料" }).click();
    await expect(onboarding).toBeVisible();
    await onboarding.getByRole("button", { name: "稍后填写" }).click();
    await expect(onboarding).toHaveCount(0);
    assert.ok(
      (await (await ctx.request.get(base + "/api/me")).json()).user.admin,
      "Closing optional onboarding keeps the admin signed in"
    );
    await menu.click();
    await page.getByRole("button", { name: "完善入会资料" }).click();
    await onboarding.getByRole("button", { name: "进入管理后台" }).click();
    await expect(page).toHaveURL(base + "/admin");
    assert.equal(
      (await (await ctx.request.get(base + "/api/me")).json()).profile
        .completed,
      false,
      "Admin entry does not fabricate membership completion"
    );
    await page.goto(base + "/");
    await expect(onboarding).toHaveCount(0);
    const filled = await ctx.request.post(base + "/api/me/onboarding", {
      headers: { Origin: base },
      data: {
        nickname: "管理员验收",
        contactType: "wechat",
        contactValue: "test_admin_qa7",
        hometown: "南昌",
        roles: ["developer"],
        introduction: "合成管理员交互验收",
      },
    });
    assert.equal(filled.status(), 200);
    await page.reload();
    await expect(onboarding).toHaveCount(0);
    const account = page.getByRole("button", { name: "账号菜单" });
    await account.hover();
    const link = page.getByRole("link", { name: "管理后台" });
    await expect(link).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(link).not.toBeVisible();
    await account.focus();
    await page.keyboard.press("Enter");
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(base + "/admin");
    const nav = page.getByRole("navigation", { name: "后台栏目" });
    const tab = async (title) => {
      const link = nav.getByRole("link", { name: new RegExp(title) });
      await expect(link).toBeVisible();
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(
        page.getByRole("heading", { name: title, exact: true })
      ).toBeVisible();
    };
    // Real browser member interaction: inspect submitted private data, change
    // the review status through explicit confirmation, and verify API readback.
    await tab("成员管理");
    const roster = (
      await (await ctx.request.get(base + adminPath + "/members")).json()
    ).members;
    const ordinary = roster.find(
      (m) => m.profile?.nickname === "独立验收合成成员"
    );
    assert.ok(ordinary);
    await page
      .getByRole("button", { name: "查看 独立验收合成成员 的资料" })
      .click();
    await expect(page.getByText(privateIntro, { exact: true })).toBeVisible();
    const mailCount = mock.mail.size;
    await page.getByLabel("新审核状态").selectOption("rejected");
    await page
      .getByRole("button", { name: "更新审核状态", exact: true })
      .click();
    await page
      .getByRole("button", { name: "确认更新审核状态", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (
            await (
              await ctx.request.get(
                base + adminPath + "/members/" + ordinary.id
              )
            ).json()
          ).member.status
      )
      .toBe("rejected");
    assert.equal(
      mock.mail.size,
      mailCount,
      "Internal review must not send user mail"
    );
    await tab("内容栏目");
    const frozen = (
      await (await ctx.request.get(base + adminPath + "/content")).json()
    ).manifest;
    const home = frozen.pages.find((p) => p.slug === "home");
    const pagesList = page.getByRole("complementary", { name: "页面列表" });
    await pagesList
      .getByRole("button", { name: new RegExp(home.title) })
      .click();
    const title = page.getByLabel(/页面标题/);
    await title.fill("QA-BROWSER-ADMIN-TITLE");
    const sync = page.locator('.cc-sync-state[role="status"]');
    await expect(sync).toHaveText("有未保存更改");
    const save = page.getByRole("button", { name: "保存更改", exact: true });
    await save.click();
    await expect
      .poll(
        async () =>
          (
            await (await ctx.request.get(base + adminPath + "/content")).json()
          ).manifest.pages.find((p) => p.slug === "home").title
      )
      .toBe("QA-BROWSER-ADMIN-TITLE");
    assert.match(
      await (await ctx.request.get(base + "/")).text(),
      /<title>QA-BROWSER-ADMIN-TITLE<\/title>/
    );
    await expect(save).toBeDisabled();
    await expect(sync).toHaveText("与数据库一致");
    await title.fill(home.title);
    await save.click();
    await expect
      .poll(
        async () =>
          (
            await (await ctx.request.get(base + adminPath + "/content")).json()
          ).manifest.pages.find((p) => p.slug === "home").title
      )
      .toBe(home.title);
    await expect(save).toBeDisabled();
    await tab("站点配置");
    await expect(page.getByText("品牌标识", { exact: true })).toBeVisible();
    await tab("媒体资源");
    await tab("数据导入");
    const oldRevision = (
      await (await ctx.request.get(base + adminPath + "/content")).json()
    ).revision;
    await expect(
      page.getByText("升级为社区版", { exact: false }).first()
    ).toBeVisible();
    // Fresh seed already includes D1V. Confirm the bounded migration is available
    // through the authenticated browser, lists the two exact targets and cannot
    // write or double-add. Legacy DB commits and races are tested at the route.
    await page.getByRole("radio", { name: /仅添加 D1V 合作伙伴/ }).check();
    await page.getByRole("button", { name: "验证并预览", exact: true }).click();
    const rosterChanges = page.getByRole("list", { name: "伙伴名单变更" });
    await expect(rosterChanges.getByRole("listitem")).toHaveCount(2);
    for (const path of ["home/home-proof-04/root", "about/partner-10/root"])
      await expect(rosterChanges.getByText(path, { exact:true })).toBeVisible();
    await page.getByRole("checkbox", { name: /我已核对来源/ }).check();
    await expect(page.getByRole("button", { name: "确认导入", exact:true })).toBeDisabled();
    await page.getByRole("radio", { name: /升级为社区版/ }).check();
    await page.getByRole("button", { name: "验证并预览", exact: true }).click();
    await expect(
      page.getByText("清单与现有数据库一致", { exact: true })
    ).toBeVisible();
    assert.equal(
      (await (await ctx.request.get(base + adminPath + "/content")).json())
        .revision,
      oldRevision
    );
    const apply = page.getByRole("button", { name: "确认导入", exact: true });
    await expect(apply).toBeDisabled();
    await page.getByRole("checkbox", { name: /我已核对来源/ }).check();
    await apply.click();
    const confirm = page.getByRole("dialog", { name: "确认导入数据？" });
    await expect(confirm).toBeVisible();
    await confirm
      .getByRole("button", { name: "确认导入", exact: true })
      .click();
    await expect(page.getByText(/导入成功/)).toBeVisible();
    assert.equal(
      (await (await ctx.request.get(base + adminPath + "/content")).json())
        .revision,
      oldRevision,
      "Reconfirm same migration unchanged"
    );
    const mobile = await browser.newContext({
      colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
      storageState: await ctx.storageState(),
    });
    await guard(mobile);
    try {
      const small = await mobile.newPage();
      await small.goto(base + "/");
      await small.getByRole("button", { name: "账号菜单" }).tap();
      const smallLink = small.getByRole("link", { name: "管理后台" });
      await expect(smallLink).toBeVisible();
      await smallLink.tap();
      await expect(small).toHaveURL(base + "/admin");
      await small.emulateMedia({ reducedMotion: "reduce" });
      const mobileNav = small.getByRole("navigation", { name: "后台栏目" });
      const destinations = mobileNav.getByRole("link");
      await expect(destinations).toHaveCount(6);
      await expect(mobileNav.getByRole("link", { name: /社区投稿/ })).toHaveCount(1);
      for (const width of [320, 390]) {
        await small.setViewportSize({ width, height: 812 });
        assert.ok(await destinations.evaluateAll((links) => links.every((el) => {
          const r = el.getBoundingClientRect();
          return r.x >= 0 && r.right <= innerWidth + 1 && r.width >= 44 &&
            r.height >= 44 && el.scrollWidth <= el.clientWidth + 1 &&
            getComputedStyle(el, "::before").transitionProperty === "none";
        })), `All six tabs must fit at ${width}px with 44px touch targets and no motion`);
      }
      const importTab = mobileNav.getByRole("link", { name: /数据导入/ });
      await importTab.tap();
      await expect(importTab).toHaveAttribute("aria-current", "page");
      await expect(small.getByRole("heading", { name: "数据导入", exact: true })).toBeVisible();
      assert.ok(
        await small.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1
        ),
        "Admin mobile page overflows viewport"
      );
    } finally {
      await mobile.close();
    }
    const regular = await browser.newContext({
      colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
    });
    await guard(regular);
    try {
      await regular.route(base + "/api/auth/d1v/start**", async (route) => {
        const issued = await route.fetch({ maxRedirects: 0 });
        const location = mock.authorize(
          issued.headers().location,
          base,
          "qa-browser-ordinary",
          { email: ordinaryEmail, verified: true }
        );
        await route.fulfill({
          response: issued,
          headers: { ...issued.headers(), location },
        });
      });
      const userPage = await regular.newPage();
      await userPage.goto(base + "/login");
      await userPage.getByRole("link", { name: /D1V/i }).click();
      await userPage.getByRole("button", { name: "账号菜单" }).click();
      await expect(
        userPage.getByRole("link", { name: "社区首页" })
      ).toBeVisible();
      await expect(
        userPage.getByRole("link", { name: "管理后台" })
      ).toHaveCount(0);
      const noAccess = await userPage.goto(base + "/admin");
      assert.equal(noAccess.status(), 403);
      await expect(
        userPage.getByRole("heading", { name: "无权访问管理后台" })
      ).toBeVisible();
    } finally {
      await regular.close();
    }
    await page.getByRole("button", { name: "退出登录", exact: true }).click();
    await expect(page).toHaveURL(base + "/login");
    assert.equal(
      (await ctx.request.get(base + adminPath + "/session")).status(),
      401
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS admin Chromium: verified D1V administrator, direct admin before onboarding, public mandatory onboarding, avatar hover/keyboard/mobile open, all five admin screens"
    );
  } finally {
    await ctx.close();
  }
}
