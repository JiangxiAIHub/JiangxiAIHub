import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { openDatabase } from "../apps/api/src/db.mjs";
import { createAdmin } from "../apps/api/src/admin/index.mjs";
import {
  importContent,
  contentRevision,
} from "../apps/api/src/content/index.mjs";
import {
  appendD1VToRosters,
  rosterTargets,
} from "../apps/api/src/content/partner-rosters.mjs";

const origin = "https://local.example.invalid";
const user = {
  id: "fixture-admin",
  role: "admin",
  email: "qa@example.invalid",
};
const list = (labels) => ({
  tag: "ul",
  attrs: { className: "partner-roster" },
  children: labels.map((name) => ({ tag: "li", attrs: {}, children: [name] })),
});
const synthetic = () => ({
  version: 1,
  pages: rosterTargets.map(([slug, key]) => ({
    slug,
    title: slug,
    sections: [
      {
        key,
        kind: "section",
        title: "合成伙伴",
        entries: [
          {
            key: "root",
            kind: "rich-block",
            node: {
              tag: "section",
              attrs: {},
              children: ["保持编辑的文字", list(["测试伙伴A", "测试伙伴B"])],
            },
          },
        ],
      },
    ],
  })),
});
const nodesOf = (s) => s.pages.map((p) => p.sections[0].entries[0].node);
const itemsOf = (s) => nodesOf(s).map((node) => node.children[1].children);
const added = {
  tag: "li",
  attrs: {},
  children: [
    { tag: "a", attrs: { href: "https://d1v.ai/" }, children: ["D1V"] },
  ],
};
async function fixture(t, manifest = synthetic()) {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  const { revision } = await importContent({ db, manifest, assets: [] });
  const svc = await createAdmin({ db, env: { PUBLIC_ORIGIN: origin } });
  async function call(
    op,
    input = {},
    rev = revision,
    actor = user,
    headers = {}
  ) {
    const response = await svc.route(
      new Request(origin + "/api/admin/content/partner-rosters/" + op, {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          "X-Profile-Owner": actor?.id ?? "",
          "If-Match": '"' + rev + '"',
          ...headers,
        },
        body: JSON.stringify(input),
      }),
      actor
    );
    return { status: response.status, ...(await response.json()) };
  }
  const rows = () =>
    db
      .prepare(
        "SELECT * FROM editorial_entries ORDER BY page_slug,section_key,entry_key"
      )
      .all();
  const stamp = () => db.prepare("SELECT * FROM editorial_revision").get();
  const audit = () =>
    db.prepare("SELECT * FROM admin_audit ORDER BY created_at").all();
  return { call, db, revision, rows, stamp, audit };
}

test("paired preview is read-only; one racing commit wins, replay is a true no-op; no delete, insert, media or page writes", async (t) => {
  const m = synthetic();
  const { call, db, revision, rows, stamp, audit } = await fixture(t, m);
  const tables = [
    "editorial_entries",
    "editorial_pages",
    "editorial_sections",
    "editorial_assets",
  ];
  for (const [i, table] of tables.entries())
    for (const verb of ["INSERT", "DELETE", ...(i ? ["UPDATE"] : [])])
      await db.exec(
        "CREATE TRIGGER forbid_" +
          i +
          "_" +
          verb +
          " BEFORE " +
          verb +
          " ON " +
          table +
          " BEGIN SELECT RAISE(ABORT,'out-of-scope write'); END;"
      );
  const baseline = await rows(),
    oldStamp = await stamp();
  const p = await call("preview");
  assert.equal(p.status, 200);
  assert.deepEqual(
    p.targets.map((t) => [t.path, t.before, t.after, t.change]),
    rosterTargets.map((r) => [r.join("/"), 2, 3, "append"])
  );
  assert.deepEqual(await rows(), baseline);
  assert.deepEqual(await stamp(), oldStamp);
  assert.equal((await audit()).length, 0);
  assert.equal(
    (await call("commit", { confirm: false, previewDigest: p.previewDigest }))
      .status,
    409
  );
  assert.equal(
    (await call("commit", { confirm: true, previewDigest: "bad" })).status,
    409
  );
  const commits = await Promise.all(
    [1, 2].map(() =>
      call("commit", { confirm: true, previewDigest: p.previewDigest })
    )
  );
  assert.deepEqual(commits.map((v) => v.status).sort(), [200, 409]);
  const { revision: next } = commits.find((v) => v.status === 200);
  assert.notEqual(revision, next);
  assert.equal(next, contentRevision(appendD1VToRosters(m).manifest, []));
  for (const [i, row] of (await rows()).entries()) {
    const before = baseline[i],
      attrs = JSON.parse(row.attrs_json),
      original = JSON.parse(before.attrs_json);
    assert.deepEqual(
      { ...row, attrs_json: null },
      { ...before, attrs_json: null }
    );
    assert.deepEqual(attrs.node.children[1].children.splice(-2), [added, " "]);
    assert.deepEqual(attrs, original);
  }
  const afterRows = await rows(),
    afterStamp = await stamp(),
    afterAudit = await audit();
  assert.equal(afterAudit.length, 1);
  assert.equal(afterAudit[0].action, "partner_rosters_append");
  const p2 = await call("preview", {}, next);
  assert.equal(p2.unchanged, true);
  assert.equal(
    (
      await call(
        "commit",
        { confirm: true, previewDigest: p2.previewDigest },
        next
      )
    ).revision,
    next
  );
  assert.deepEqual(await rows(), afterRows);
  assert.deepEqual(await stamp(), afterStamp);
  assert.deepEqual(await audit(), afterAudit);
});

test("missing/duplicate/replaced list, unexpected li shape or ambiguous preexisting D1V abort both; partial valid prior append is supported", async (t) => {
  for (const mut of [
    (n) => {
      n.children = [];
    },
    (n) => n.children.push(structuredClone(n.children[1])),
    (n) => {
      n.children[1].tag = "div";
    },
    (n) => {
      n.children[1].children[0].tag = "span";
    },
    (n) => {
      n.children[1].children[0].children = ["d1v.ai"];
    },
    (n) => {
      n.children[1].children = [added, added];
    },
    (n) => {
      n.children[1].children = [
        {
          tag: "li",
          attrs: {},
          children: [
            {
              tag: "a",
              attrs: { href: "https://example.com/" },
              children: ["D1V"],
            },
          ],
        },
      ];
    },
  ]) {
    const m = synthetic();
    mut(nodesOf(m)[1]);
    const before = structuredClone(m);
    assert.deepEqual(appendD1VToRosters(m), {
      conflicts: ["about/partner-10/root"],
    });
    assert.deepEqual(m, before);
  }
  const m = synthetic();
  itemsOf(m)[0].push(added);
  let patch = appendD1VToRosters(m);
  assert.deepEqual(
    patch.targets.map((t) => t.change),
    ["unchanged", "append"]
  );
  assert.deepEqual(patch.manifest.pages[0], m.pages[0]);
  const { call, rows, audit } = await fixture(t, { ...m, pages: [m.pages[0]] });
  const before = await rows();
  const r = await call("preview");
  assert.equal(r.status, 409);
  assert.deepEqual(r.paths, ["about/partner-10/root"]);
  assert.deepEqual(await rows(), before);
  assert.equal((await audit()).length, 0);
});

test("second-target SQL error rolls back the first row, revision and audit", async (t) => {
  const { call, db, rows, stamp, audit } = await fixture(t);
  const before = await rows(),
    old = await stamp(),
    p = await call("preview");
  await db.exec(
    "CREATE TRIGGER fail_last BEFORE UPDATE ON editorial_entries WHEN OLD.page_slug='about' BEGIN SELECT RAISE(ABORT,'offline failure fixture'); END;"
  );
  assert.equal(
    (await call("commit", { confirm: true, previewDigest: p.previewDigest }))
      .status,
    503
  );
  assert.deepEqual(await rows(), before);
  assert.deepEqual(await stamp(), old);
  assert.equal((await audit()).length, 0);
});

test("authorization, owner and origin binding, request allowlist; intervening edits invalidate preview", async (t) => {
  const m = synthetic(),
    { call, db, rows } = await fixture(t, m);
  assert.equal((await call("preview", {}, undefined, null)).status, 401);
  assert.equal(
    (await call("preview", {}, undefined, { ...user, role: "member" })).status,
    403
  );
  assert.equal(
    (
      await call("preview", {}, undefined, user, {
        Origin: "https://elsewhere.invalid",
      })
    ).status,
    403
  );
  assert.equal(
    (
      await call("preview", {}, undefined, user, {
        "X-Profile-Owner": "someone-else",
      })
    ).status,
    409
  );
  for (const payload of [
    { manifest: m },
    { confirmDeletes: true },
    { seed: true },
  ])
    assert.equal((await call("preview", payload)).status, 422);
  const p = await call("preview");
  nodesOf(m)[0].children[0] = "另外的管理员添加的最新文字";
  await importContent({ db, manifest: m, assets: [], replace: true });
  const state = await rows();
  assert.equal(
    (await call("commit", { confirm: true, previewDigest: p.previewDigest }))
      .error,
    "stale_revision"
  );
  assert.deepEqual(await rows(), state);
});

test("reviewed fresh install already contains exactly one linked D1V in both rosters", () => {
  const source = JSON.parse(
    readFileSync(
      new URL("../apps/api/content/public-pages.json", import.meta.url)
    )
  );
  const plan = appendD1VToRosters(source);
  assert.deepEqual(
    plan.targets.map((t) => t.change),
    ["unchanged", "unchanged"]
  );
  assert.deepEqual(plan.manifest, source);
});
