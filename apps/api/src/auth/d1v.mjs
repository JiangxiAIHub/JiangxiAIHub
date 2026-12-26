import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { digest, randomToken } from "./store.mjs";
import { normalizeEmail } from "./email.mjs";

export function localReturnTo(value, publicOrigin) {
  if (
    typeof value !== "string" ||
    value.length > 1800 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u001f]/.test(value)
  )
    return "/";
  const url = new URL(value, publicOrigin);
  return url.origin === publicOrigin &&
    !url.pathname.startsWith("//") &&
    !/^\/api(?:\/|$)/i.test(url.pathname)
    ? url.pathname + url.search + url.hash
    : "/";
}

export function d1vAuth({ env, store, fetchImpl, publicOrigin }) {
  const issuer = "https://api.d1v.ai";
  const enabled = Boolean(
    env.D1V_OAUTH_CLIENT_ID &&
      env.D1V_OAUTH_CLIENT_SECRET &&
      (!env.D1V_OAUTH_ISSUER || env.D1V_OAUTH_ISSUER === issuer)
  );
  const redirectUri = publicOrigin + "/api/auth/d1v/callback";
  const clientId = env.D1V_OAUTH_CLIENT_ID;
  let cached;
  async function discover(now) {
    if (cached && cached.expires > now) return cached;
    const res = await fetchImpl(issuer + "/.well-known/openid-configuration", {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error("Discovery unavailable");
    const m = await res.json();
    if (
      m.issuer !== issuer ||
      ![m.authorization_endpoint, m.token_endpoint, m.jwks_uri].every(
        (item) => {
          const url = new URL(item);
          return url.origin === issuer && !url.username && !url.password;
        }
      )
    )
      throw new Error("Unexpected provider metadata");
    const keyset = createRemoteJWKSet(new URL(m.jwks_uri), {
      [customFetch]: fetchImpl,
      timeoutDuration: 8000,
    });
    cached = { m, keyset, expires: now + 3600 };
    return cached;
  }
  async function start(returnTo, prevFlow, now) {
    const { m } = await discover(now);
    const flow = randomToken(),
      state = randomToken(),
      nonce = randomToken(),
      verifier = randomToken();
    const allowed = await store.db.transaction(async (tx) => {
      if (!(await store.take(tx, "oidc:start:global", 300, 60, now)))
        return false;
      if (prevFlow)
        await tx
          .prepare("DELETE FROM auth_flows WHERE key_hash=?")
          .run(digest(prevFlow));
      await tx
        .prepare("INSERT INTO auth_flows VALUES (?,?,?,?,?,?)")
        .run(
          digest(flow),
          state,
          nonce,
          verifier,
          localReturnTo(returnTo, publicOrigin),
          now + 600
        );
      return true;
    });
    if (!allowed) return null;
    const url = new URL(m.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: "code",
      scope: "openid profile email",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: digest(verifier),
      code_challenge_method: "S256",
      state,
      nonce,
    });
    return { flow, location: url.href };
  }
  async function finish(query, flow, oldSession, now) {
    if (!flow || !query.get("state")) throw new Error("Missing flow");
    // Claim only the state that belongs to this browser, once, before any exchange.
    const saved = await store.db
      .prepare(
        "DELETE FROM auth_flows WHERE key_hash=? AND state=? AND expires>? RETURNING *"
      )
      .get(digest(flow), query.get("state"), now);
    if (
      !saved ||
      query.has("error") ||
      query.get("iss") !== issuer ||
      !query.get("code")
    )
      throw new Error("Invalid flow");
    const { m, keyset } = await discover(now);
    const formField = (value) =>
      new URLSearchParams({ x: value }).toString().slice(2);
    const basic = Buffer.from(
      formField(clientId) + ":" + formField(env.D1V_OAUTH_CLIENT_SECRET)
    ).toString("base64");
    const res = await fetchImpl(m.token_endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "Basic " + basic,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: query.get("code"),
        redirect_uri: redirectUri,
        code_verifier: saved.verifier,
      }),
    });
    if (!res.ok) throw new Error("Exchange unavailable");
    const { id_token } = await res.json();
    const { payload } = await jwtVerify(id_token, keyset, {
      issuer,
      audience: clientId,
      algorithms: ["ES256"],
      requiredClaims: ["exp", "iat", "sub", "nonce"],
      maxTokenAge: 600,
      clockTolerance: 5,
      currentDate: new Date(now * 1000),
    });
    if (
      payload.nonce !== saved.nonce ||
      typeof payload.sub !== "string" ||
      !payload.sub.trim() ||
      payload.sub.length > 255 ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && !payload.azp) ||
      (payload.azp !== undefined && payload.azp !== clientId)
    )
      throw new Error("Invalid identity claims");
    const display = payload.name ?? payload.preferred_username;
    const token = await store.db.transaction(async (tx) =>
      store.session(
        tx,
        await store.d1vUser(tx, {
          sub: payload.sub,
          email: normalizeEmail(payload.email),
          verified: payload.email_verified === true,
          name:
            typeof display === "string"
              ? display.trim().slice(0, 100) || null
              : null,
        }),
        oldSession,
        now
      )
    );
    // No upstream access, refresh, or identity token is persisted or passed to the browser.
    return { token, returnTo: saved.return_to };
  }
  return { enabled, start, finish };
}
