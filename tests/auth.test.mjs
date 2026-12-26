import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { createAuth } from "../apps/api/src/auth/index.mjs";
import { localReturnTo } from "../apps/api/src/auth/d1v.mjs";
import { openDatabase } from "../apps/api/src/db.mjs";

const origin = "https://community.example.test",
  issuer = "https://api.d1v.ai",
  clientId = "fixture-client";
const redirectUri = origin + "/api/auth/d1v/callback";
const hash = (x) => createHash("sha256").update(x).digest("base64url");
function sessionCookie(res) {
  return (
    res.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-jx_session="))
      ?.split(";")[0] ?? ""
  );
}
async function harness(t, patch = {}) {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  const key = await generateKeyPair("ES256", { extractable: true });
  const keys = [
    {
      ...(await exportJWK(key.publicKey)),
      kid: "one",
      alg: "ES256",
      use: "sig",
    },
  ];
  let time = Math.floor(Date.now() / 1000),
    mailFails = false;
  const messages = [],
    grants = new Map();
  const env = {
    PUBLIC_ORIGIN: origin,
    AUTH_SECRET: "fixture-only-entropy-".repeat(3),
    RESEND_API_KEY: "test",
    RESEND_FROM_EMAIL: "login@example.test",
    D1V_OAUTH_CLIENT_ID: clientId,
    D1V_OAUTH_CLIENT_SECRET: "client-secret",
    ...patch,
  };
  const meta = {
    issuer,
    authorization_endpoint: issuer + "/oauth/authorize",
    token_endpoint: issuer + "/oauth/token",
    jwks_uri: issuer + "/oauth/jwks.json",
  };
  async function fixtureFetch(input, init = {}) {
    const url = String(input.url ?? input);
    if (url === "https://api.resend.com/emails") {
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer test"
      );
      if (mailFails) return new Response(null, { status: 503 });
      messages.push(JSON.parse(init.body));
      return Response.json({ id: "fake-delivery" });
    }
    if (url === issuer + "/.well-known/openid-configuration")
      return Response.json(meta);
    if (url === meta.jwks_uri) return Response.json({ keys });
    if (url === meta.token_endpoint) {
      const grant = grants.get(init.body.get("code"));
      grants.delete(init.body.get("code"));
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Basic " + Buffer.from(clientId + ":client-secret").toString("base64")
      );
      assert.equal(init.body.get("redirect_uri"), redirectUri);
      assert.equal(init.body.get("grant_type"), "authorization_code");
      if (!grant || hash(init.body.get("code_verifier")) !== grant.challenge)
        return new Response(null, { status: 400 });
      const claims = {
        iss: issuer,
        aud: clientId,
        sub: "test-subject",
        iat: time,
        exp: time + 120,
        nonce: grant.nonce,
        ...grant.claims,
      };
      const token = await new SignJWT(claims)
        .setProtectedHeader({ alg: "ES256", kid: "one" })
        .sign(grant.key ?? key.privateKey);
      return Response.json({ id_token: token, access_token: "not-stored" });
    }
    throw Error(
      "Unexpected network dependency: offline test rejects unrecognized URL"
    );
  }
  const auth = await createAuth({
    db,
    env,
    fetchImpl: fixtureFetch,
    clock: () => time,
  });
  const call = (
    path,
    {
      body,
      cookie = "",
      write = body !== undefined,
      requestOrigin = origin,
    } = {}
  ) =>
    auth.route(
      new Request(origin + "/api/auth/" + path, {
        method: write ? "POST" : "GET",
        headers: {
          Cookie: cookie,
          Origin: requestOrigin,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
    );
  async function start({
    returnTo = "/events",
    claims = {},
    badKey,
    session = "",
  } = {}) {
    const response = await call(
      "d1v/start?returnTo=" + encodeURIComponent(returnTo),
      { cookie: session }
    );
    assert.equal(response.status, 303);
    const dest = new URL(response.headers.get("Location"));
    assert.equal(dest.origin + dest.pathname, meta.authorization_endpoint);
    assert.equal(dest.searchParams.get("client_id"), clientId);
    assert.equal(dest.searchParams.get("redirect_uri"), redirectUri);
    assert.equal(dest.searchParams.get("code_challenge_method"), "S256");
    const state = dest.searchParams.get("state"),
      code = "code-" + state;
    grants.set(code, {
      challenge: dest.searchParams.get("code_challenge"),
      nonce: dest.searchParams.get("nonce"),
      claims,
      key: badKey,
    });
    return {
      path: "d1v/callback?" + new URLSearchParams({ state, iss: issuer, code }),
      cookie: response.headers.getSetCookie()[0].split(";")[0],
    };
  }
  async function oidc(options) {
    const { path, cookie } = await start(options);
    return call(path, {
      cookie: cookie + (options?.session ? "; " + options.session : ""),
    });
  }
  const lastCode = () => messages.at(-1).text.match(/\d{6}/)[0];
  const verify = (email, code, cookie = "") =>
    call("email/verify", { body: { email, code }, cookie });
  const user = (cookie) =>
    auth.user(new Request(origin, { headers: { Cookie: cookie } }));
  return {
    db,
    messages,
    call,
    start,
    oidc,
    lastCode,
    verify,
    user,
    advance: (n) => {
      time += n;
    },
    failMail: () => {
      mailFails = true;
    },
  };
}

test("email code -> durable user, hashed DB values, single-use race, rotated/revoked session", async (t) => {
  const h = await harness(t),
    email = "member@example.test";
  const send = () =>
    h.call("email/request", { body: { email: " Member@Example.Test " } });
  assert.equal((await send()).status, 202);
  assert.deepEqual(h.messages[0].to, [email]);
  assert.equal((await send()).status, 429);
  const code = h.lastCode();
  const row = await h.db.prepare("SELECT * FROM auth_email_codes").get();
  assert(!Object.values(row).includes(code));
  assert(!Object.values(row).includes(email));
  const result = await Promise.all([
    h.verify(email, code),
    h.verify(email, code),
  ]);
  assert.deepEqual(result.map((v) => v.status).sort(), [200, 401]);
  const ok = result.find((v) => v.ok),
    cookie = sessionCookie(ok),
    header = ok.headers.getSetCookie()[0];
  for (const s of ["__Host-", "HttpOnly", "Secure", "SameSite=Lax", "Path=/"])
    assert.ok(header.includes(s));
  const me = await h.user(cookie);
  assert.equal(me.email, email);
  h.advance(61);
  await send();
  const ok2 = await h.verify(email, h.lastCode(), cookie),
    cookie2 = sessionCookie(ok2);
  assert.notEqual(cookie, cookie2);
  assert.equal(await h.user(cookie), null);
  assert.equal((await h.user(cookie2)).id, me.id);
  assert.equal(
    (await h.call("logout", { cookie: cookie2, write: true })).status,
    200
  );
  assert.equal(await h.user(cookie2), null);
  h.advance(61);
  await send();
  const cookie3 = sessionCookie(await h.verify(email, h.lastCode()));
  assert.equal((await h.user(cookie3)).id, me.id);
  h.advance(14 * 86400 + 1);
  assert.equal(await h.user(cookie3), null);
});

test("OTP attempt/expiry/resend limits, exact origin, service unavailable and disabled fail closed", async (t) => {
  const h = await harness(t),
    email = "checks@example.test",
    body = { email };
  assert.equal(
    (
      await h.call("email/request", {
        body,
        requestOrigin: "https://another.example.test",
      })
    ).status,
    403
  );
  assert.equal((await h.call("email/request", { body })).status, 202);
  let code = h.lastCode(),
    wrong = code === "000000" ? "999999" : "000000";
  for (let i = 0; i < 5; i++)
    assert.equal((await h.verify(email, wrong)).status, 401);
  assert.equal((await h.verify(email, code)).status, 401);
  h.advance(61);
  await h.call("email/request", { body });
  code = h.lastCode();
  h.advance(601);
  assert.equal((await h.verify(email, code)).status, 401);
  h.failMail();
  assert.equal((await h.call("email/request", { body })).status, 503);
  assert.equal(
    await h.db.prepare("SELECT * FROM auth_email_codes").get(),
    undefined
  );
  const off = await harness(t, {
    RESEND_API_KEY: "",
    D1V_OAUTH_CLIENT_SECRET: "",
  });
  assert.deepEqual(await (await off.call("options")).json(), {
    d1v: false,
    email: false,
  });
  assert.equal((await off.call("email/request", { body })).status, 503);
  assert.equal(
    (await off.call("d1v/start")).headers.get("Location"),
    origin + "/login?error=d1v_unavailable"
  );
});

test("d1v discovery + PKCE, signed ID token, original safe path, verified mail cross-login and subject stability", async (t) => {
  const h = await harness(t),
    email = "linked@example.test";
  await h.call("email/request", { body: { email } });
  const emailUser = await h.user(
    sessionCookie(await h.verify(email, h.lastCode()))
  );
  // No verified claim, no automatic association. Reject, do not create a duplicate.
  const rejected = await h.oidc({ claims: { email, email_verified: false } });
  assert.equal(sessionCookie(rejected), "");
  assert.equal(
    (await h.db.prepare("SELECT count(*) AS n FROM auth_users").get()).n,
    1
  );
  const granted = await h.oidc({
    returnTo: "/events?q=1",
    claims: { email, email_verified: true },
  });
  assert.equal(granted.headers.get("Location"), origin + "/events?q=1");
  assert.equal((await h.user(sessionCookie(granted))).id, emailUser.id);
  // Optional profile sharing: the same subject still returns to its account without email.
  const repeat = await h.oidc({ returnTo: "//elsewhere.example" });
  assert.equal(repeat.headers.get("Location"), origin + "/");
  assert.equal((await h.user(sessionCookie(repeat))).id, emailUser.id);
  const separate = await h.oidc({ claims: { sub: "wallet-only" } });
  const wallet = await h.user(sessionCookie(separate));
  assert.notEqual(wallet.id, emailUser.id);
  assert.equal(wallet.email, undefined);
});

test("d1v declines wrong browser/state, wrong issuer, replay, bad signature/audience/time/nonce, expired flow", async (t) => {
  const h = await harness(t),
    f = await h.start();
  assert.equal(sessionCookie(await h.call(f.path)), "");
  assert.equal(
    sessionCookie(
      await h.call(f.path.replace("state=", "state=wrong-"), {
        cookie: f.cookie,
      })
    ),
    ""
  );
  assert.ok(sessionCookie(await h.call(f.path, { cookie: f.cookie })));
  assert.equal(sessionCookie(await h.call(f.path, { cookie: f.cookie })), "");
  const f2 = await h.start();
  assert.equal(
    sessionCookie(
      await h.call(f2.path.replace(encodeURIComponent(issuer), "bad"), {
        cookie: f2.cookie,
      })
    ),
    ""
  );
  for (const claims of [
    { nonce: "bad" },
    { aud: "other" },
    { azp: "other" },
    { exp: 1 },
    { iss: "other" },
  ]) {
    const response = await h.oidc({ claims });
    assert.equal(response.headers.get("Location"), origin + "/login?error=d1v");
    assert.equal(sessionCookie(response), "");
  }
  const badKey = (await generateKeyPair("ES256")).privateKey;
  assert.equal(sessionCookie(await h.oidc({ badKey })), "");
  const f3 = await h.start();
  h.advance(601);
  assert.equal(sessionCookie(await h.call(f3.path, { cookie: f3.cookie })), "");
});

test("return path is same-origin after URL normalization", () => {
  for (const value of [
    "https://outside.test/",
    "//outside.test/",
    "/..//outside.test",
    "/%2e%2e//outside.test",
    "/api/auth/logout",
  ]) {
    assert.equal(localReturnTo(value, origin), "/");
  }
  assert.equal(
    localReturnTo("/events?type=local#today", origin),
    "/events?type=local#today"
  );
});
