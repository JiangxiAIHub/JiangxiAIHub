// Local synthetic verification of the production web-standard adapter. This
// deliberately does not read shell/database credentials or deploy anything.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { makeHandler } from "../../api/index.mjs";
import { openDatabase } from "../../apps/api/src/db.mjs";
import { provider, fixtureEnv } from "./provider.mjs";
import { setRoleByEmail } from "../../apps/api/src/auth/roles.mjs";

// Vercel serves build/client before SSR; verify the retired static source is
// absent from that deployment artifact and the moved stylesheet is intact.
const web = new URL("../../apps/web/", import.meta.url);
for (const file of ["styles.css", "robots.txt", "sitemap.xml", "favicon.svg",
  "favicon.png", "favicon.ico", "brand/community-touch.png", "brand/community-mark.webp", "img/gallery-02-nc1.webp"]) {
  assert.deepEqual(
    await readFile(new URL("build/client/" + file, web)),
    await readFile(new URL("public/" + file, web)),
    "Vercel output keeps the live asset bytes: " + file
  );
}
for (const file of ["index.html", "events.html", "events/ganzhou-ai-launch.html",
  "main.js", "events-data.js"]) {
  await assert.rejects(
    () => readFile(new URL("build/client/" + file, web)),
    { code: "ENOENT" }
  );
}
console.log("PASS Vercel static output: current CSS, crawler files, logos and media retained; retired HTML/JS not published");

const db = await openDatabase({ DATABASE_PATH: ":memory:" });
const origin = "https://jx-qa-no-network-dev.d0v.xyz";
const email = "admin@example.test";
const env = {
  ...fixtureEnv,
  D1V_OAUTH_APP_ORIGINS: "https://jx-qa-no-network.d0v.xyz " + origin,
};
try {
  // Fail closed before any database or provider access when a valid production
  // origin, approved database, or sufficiently strong secret is missing.
  await assert.rejects(() =>
    makeHandler({
      db,
      env: { ...env, PUBLIC_ORIGIN: "http://localhost:3000" },
    })
  );
  await assert.rejects(() =>
    makeHandler({
      db,
      env: {
        ...env,
        D1V_OAUTH_APP_ORIGINS:
          origin + " https://another-no-network-dev.d0v.xyz",
      },
    })
  );
  await assert.rejects(() =>
    makeHandler({ db, env: { ...env, AUTH_SECRET: "" } })
  );
  await assert.rejects(() => makeHandler({ env }));
  const mock = await provider();
  const handle = await makeHandler({ db, env, fetchImpl: mock.fetchImpl });
  // The first administrator is appointed in the database by the operator tool
  // (scripts/admin-role.mjs grant); no deployment variable confers admin.
  await setRoleByEmail(db, email, "admin", { provision: true });
  let cookie = "";
  async function req(path, method = "GET", data, other = {}, host = origin) {
    return handle(
      new Request(host + path, {
        method,
        headers: {
          Origin: origin,
          ...(cookie ? { Cookie: cookie } : {}),
          ...(data === undefined ? {} : { "Content-Type": "application/json" }),
          ...other,
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      })
    );
  }
  assert.equal((await req("/api/health")).status, 200);
  assert.equal((await req("/")).status, 503);
  assert.equal((await req("/login?returnTo=%2Fadmin")).status, 200);
  const anon = await req("/admin");
  assert.ok([302, 303].includes(anon.status));
  assert.equal(new URL(anon.headers.get("location"), origin).origin, origin);
  // Host-derived values must never become an OAuth callback origin. Verify
  // the adapter explicitly chooses the only registered development origin.
  const oauth = await req(
    "/api/auth/d1v/start?returnTo=%2Fadmin",
    "GET",
    undefined,
    {},
    "https://untrusted-host.invalid"
  );
  assert.equal(oauth.status, 303);
  assert.equal(
    new URL(oauth.headers.get("location")).searchParams.get("redirect_uri"),
    origin + "/api/auth/d1v/callback"
  );
  const tooBig = await req("/api/auth/email/request", "POST", {
    email,
    invalid: "x".repeat(70_000),
  });
  assert.equal(tooBig.status, 413);
  assert.equal(mock.mail.size, 0, "Body rejection never contacts provider");
  assert.equal(
    (
      await req(
        "/api/auth/email/request",
        "POST",
        { email },
        {
          Origin: "https://untrusted-host.invalid",
        }
      )
    ).status,
    403
  );
  assert.equal(
    (await req("/api/auth/email/request", "POST", { email })).status,
    202
  );
  const verified = await req("/api/auth/email/verify", "POST", {
    email,
    code: mock.mail.get(email),
  });
  assert.equal(verified.status, 200);
  const token = verified.headers
    .getSetCookie()
    .find((x) => x.startsWith("__Host-jx_session="));
  assert.ok(token && /; Secure(?:;|$)/.test(token));
  assert.match(token, /; HttpOnly(?:;|$)/);
  assert.match(token, /; SameSite=Lax(?:;|$)/);
  assert.doesNotMatch(token, /; Domain=/i);
  cookie = token.split(";")[0];
  const me = await (await req("/api/admin/session")).json();
  assert.equal(me.admin, true);
  assert.equal((await req("/admin")).status, 200);
  const h = {
    "If-Match": '"uninitialized"',
    "X-Profile-Owner": me.user.id,
  };
  const preview = await (
    await req(
      "/api/admin/content/import/preview",
      "POST",
      {
        seed: true,
        mode: "local",
      },
      h
    )
  ).json();
  assert.equal(preview.counts.pages, 17);
  assert.equal((await req("/api/public/pages")).status, 503);
  const unseededHome = await req("/");
  assert.ok(
    [302, 303, 503].includes(unseededHome.status),
    "Admin empty homepage may redirect to importer, never fake successful content"
  );
  if (unseededHome.status !== 503)
    assert.equal(
      new URL(unseededHome.headers.get("location"), origin).pathname,
      "/admin"
    );
  const commit = await req(
    "/api/admin/content/import/commit",
    "POST",
    {
      seed: true,
      mode: "local",
      previewDigest: preview.previewDigest,
      confirm: true,
    },
    h
  );
  assert.equal(commit.status, 200);
  const content = await commit.json();
  assert.equal(content.manifest.pages.length, 17);
  const homepage = await req("/");
  assert.equal(homepage.status, 200);
  assert.match(await homepage.text(), /江西 AI 圈/);
  assert.match(homepage.headers.get("cache-control"), /no-store/);
  assert.equal((await req("/events/ganzhou-ai-launch")).status, 200);
  // A complete verified editorial payload (> ordinary 64 KiB) remains
  // usable at the adapter's 1 MiB limit, without opening auth body limits.
  const updateHeaders = { ...h, "If-Match": '"' + content.revision + '"' };
  const full = { manifest: content.manifest };
  assert.ok(Buffer.byteLength(JSON.stringify(full)) > 65536);
  assert.equal(
    (await req("/api/admin/content", "PUT", full, updateHeaders)).status,
    200
  );
  assert.equal(
    (
      await req(
        "/api/admin/content",
        "PUT",
        {
          invalid: "x".repeat(1024 * 1024 + 1),
        },
        updateHeaders
      )
    ).status,
    413
  );
  console.log(
    "PASS isolated Vercel adapter: configured dev origin/HTTPS Secure cookies, bounded body sizes, empty DB admin OTP/import, real SSR+article readback; no live infrastructure or provider use"
  );
} finally {
  await db.close();
}
