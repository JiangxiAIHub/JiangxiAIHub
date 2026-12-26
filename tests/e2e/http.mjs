// Useful for headless CI without a browser installed. Not a replacement for the
// interactive acceptance run: the full command executes both.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { request } from "playwright";
import { pages } from "./routes.mjs";

export async function httpAcceptance(base, mock) {
  const client = await request.newContext({ baseURL: base, maxRedirects: 0 });
  try {
    for (const [route, marker] of pages) {
      let r = await client.get(route);
      assert.equal(r.status(), route === "/404" ? 404 : 200, route);
      const html = await r.text(),
        normalize = (t) => t.replace(/\s+/g, "");
      assert.ok(
        normalize(html.replace(/<[^>]*>/g, "")).includes(normalize(marker)),
        route + " missing SSR page content"
      );
      const old = route === "/" ? "/index.html" : route + ".html";
      r = await client.get(old + "?from=bookmark");
      if (route === "/404" && r.status() === 404) continue;
      assert.ok([301, 302, 307, 308].includes(r.status()), old + " redirects");
      const u = new URL(r.headers().location, base);
      assert.equal(u.pathname, route);
      assert.equal(u.search, "?from=bookmark");
    }
    assert.equal((await client.get("/nonexistent-publication")).status(), 404);
    // Static-site retirement must not remove assets still used by Remix.
    for (const [file, type] of [
      ["styles.css", /text\/css/i],
      ["robots.txt", /text\/plain/i],
      ["sitemap.xml", /(?:application|text)\/xml/i],
    ]) {
      const response = await client.get("/" + file);
      assert.equal(response.status(), 200, file);
      assert.match(response.headers()["content-type"], type, file);
      assert.deepEqual(
        await response.body(),
        await readFile(new URL("../../apps/web/public/" + file, import.meta.url)),
        "Serve the active Remix asset bytes: " + file
      );
    }
    for (const retired of ["/main.js", "/events-data.js"]) {
      assert.equal((await client.get(retired)).status(), 404, retired);
    }
    const start = await client.get("/api/auth/d1v/start?returnTo=%2Fevents");
    assert.equal(start.status(), 303);
    const back = mock.authorize(
      start.headers().location,
      base,
      "fixture-http-subject"
    );
    const exchange = await client.get(back);
    assert.equal(exchange.status(), 303);
    assert.equal(
      new URL(exchange.headers().location, base).pathname,
      "/events"
    );
    const me = await (await client.get("/api/me")).json();
    assert.equal(me.profile.completed, false);
    const post = (data, verb = "post", header = {}) =>
      client[verb]("/api/me/onboarding", {
        headers: { Origin: base, ...header },
        data,
      });
    assert.equal((await post({})).status(), 422);
    assert.equal(
      (
        await post({ roles: ["academic", "developer", "other"] }, "patch")
      ).status(),
      422
    );
    assert.equal(
      (
        await post({ nickname: "不应保存" }, "patch", {
          "X-Profile-Owner": "wrong-account",
        })
      ).status(),
      409
    );
    assert.equal(
      (
        await post({ nickname: "不能跨站保存" }, "patch", {
          Origin: "http://other.invalid",
        })
      ).status(),
      403
    );
    const draft = {
      nickname: "QA 会员",
      contactType: "phone",
      contactValue: "+86 138 0000 0000",
      hometown: "景德镇",
      roles: ["academic", "other"],
      school: "合成大学",
      otherRole: "社区策展",
      introduction: "想和大家交流 AI 工具实践。",
    };
    let r = await post(draft, "patch");
    assert.equal(r.status(), 200);
    assert.equal((await r.json()).profile.completed, false);
    for (const endpoint of [
      "/api/public/pages",
      "/api/public/pages/home",
      "/api/public/pages/talents",
      "/api/public/assets",
    ]) {
      const res = await client.get(endpoint);
      const text = await res.text();
      assert.equal(res.status(), 200);
      assert.ok(
        !text.includes(draft.contactValue) &&
          !text.includes(draft.introduction),
        "Public content API must not include signed-in private profile"
      );
      assert.ok(
        !text.includes(me.user.id),
        "Public editorial data must not expose member id"
      );
    }
    // A new login must resume the original draft from persisted account state,
    // not from a cookie-encoded profile or browser storage.
    const leave = await client.post("/api/auth/logout", {
      headers: { Origin: base },
      data: {},
    });
    assert.equal(leave.status(), 200);
    const restart = await client.get("/api/auth/d1v/start?returnTo=%2Fabout");
    await client.get(
      mock.authorize(restart.headers().location, base, "fixture-http-subject")
    );
    const resumed = await (await client.get("/api/me")).json();
    assert.equal(resumed.user.id, me.user.id);
    assert.equal(resumed.profile.completed, false);
    assert.equal(resumed.profile.contactValue, draft.contactValue);
    assert.deepEqual(resumed.profile.roles, draft.roles);
    assert.match(
      await (await client.get("/about")).text(),
      /aria-label="完善入会资料"/
    );
    r = await post({}, "post");
    assert.equal(r.status(), 200);
    assert.equal((await r.json()).profile.completed, true);
    assert.doesNotMatch(
      await (await client.get("/about")).text(),
      /<dialog[^>]*aria-label="完善入会资料"/
    );
    const out = await client.post("/api/auth/logout", {
      headers: { Origin: base },
      data: {},
    });
    assert.equal(out.status(), 200);
    assert.equal((await (await client.get("/api/me")).json()).user, null);
    const signedOutDoc = await client.get("/about");
    assert.match(signedOutDoc.headers()["cache-control"], /no-store/);
    const doc = await signedOutDoc.text();
    assert.ok(
      !doc.includes(draft.contactValue) && !doc.includes(draft.introduction)
    );
    for (const idToken of mock.responses) assert.ok(!doc.includes(idToken));

    const address = "http-check@example.test",
      opts = { headers: { Origin: base }, data: { email: address } };
    const sent = await client.post("/api/auth/email/request", opts);
    assert.equal(sent.status(), 202);
    const verified = await client.post("/api/auth/email/verify", {
      ...opts,
      data: { ...opts.data, code: mock.mail.get(address) },
    });
    assert.equal(verified.status(), 200);
    const second = await (await client.get("/api/me")).json();
    assert.equal(second.profile.completed, false);
    assert.notEqual(second.user.id, me.user.id);
    assert.equal(second.profile.contactValue, "");
    console.log(
      "PASS HTTP: 17 SSR routes / 17 bookmarked legacy aliases with query / 404, active CSS and crawler files byte-identical, retired scripts absent, real cookie jar, D1V signed exchange / email OTP, incomplete/account guards, fresh sign-in restores DB draft + SSR dialog, valid completion removes dialog, logout hides private data, identity isolation"
    );
  } finally {
    await client.dispose();
  }
}
