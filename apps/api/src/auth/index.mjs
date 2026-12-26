import { authStore, digest, SESSION_SECONDS } from "./store.mjs";
import { emailAuth, normalizeEmail } from "./email.mjs";
import { d1vAuth } from "./d1v.mjs";

const errors = {
  invalid_input: "请检查输入内容。",
  wrong_origin: "请求来源无效，请刷新页面重试。",
  not_configured: "此登录方式尚未配置。",
  temporarily_unavailable: "登录服务暂时不可用，请稍后重试。",
  rate_limited: "操作过于频繁，请稍后再试。",
  invalid_code: "验证码不正确或已过期。",
  method_not_allowed: "请求方式不正确。",
};
const headers = () =>
  new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    Vary: "Cookie",
  });
function json(payload, status = 200, extra = {}) {
  const h = headers();
  h.set("Content-Type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(extra)) h.set(key, value);
  return new Response(JSON.stringify(payload), { status, headers: h });
}
const fail = (code, status, extra) =>
  json({ code, error: errors[code] }, status, extra);
const redirect = (location) => {
  const h = headers();
  h.set("Location", location);
  return new Response(null, { status: 303, headers: h });
};
function getCookie(req, name) {
  const item = (req.headers.get("Cookie") || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(name + "="));
  const value = item?.slice(name.length + 1);
  return /^[a-zA-Z0-9_-]{43}$/.test(value ?? "") ? value : null;
}
async function jsonInput(req) {
  if (
    req.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json"
  )
    return null;
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? body
      : null;
  } catch {
    return null;
  }
}
export async function createAuth({
  db,
  env,
  fetchImpl = fetch,
  clock = () => Math.floor(Date.now() / 1000),
  initializeSchema = true,
}) {
  const configured =
    env.PUBLIC_ORIGIN ||
    (env.NODE_ENV === "production" ? undefined : "http://127.0.0.1:3000");
  const target = new URL(configured);
  const publicOrigin = target.origin;
  const secure = target.protocol === "https:";
  if (
    target.username ||
    target.password ||
    configured.replace(/\/$/, "") !== publicOrigin ||
    (!secure &&
      !(
        target.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) &&
        env.NODE_ENV !== "production"
      ))
  ) {
    throw new Error(
      "PUBLIC_ORIGIN must be an HTTPS web origin (HTTP loopback permitted in development)."
    );
  }
  const sessionName = (secure ? "__Host-" : "") + "jx_session",
    flowName = (secure ? "__Host-" : "") + "jx_flow";
  function setCookie(response, name, value, ttl) {
    response.headers.append(
      "Set-Cookie",
      name +
        "=" +
        value +
        "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
        ttl +
        (secure ? "; Secure" : "")
    );
    return response;
  }
  const store = authStore(db, { initializeSchema });
  await store.ready;
  const email = emailAuth({ env, store, fetchImpl }),
    oidc = d1vAuth({ env, store, fetchImpl, publicOrigin });
  let nextPrune = 0;
  async function route(req) {
    const url = new URL(req.url),
      path = url.pathname;
    const routes = {
      "/api/auth/options": "GET",
      "/api/auth/d1v/start": "GET",
      "/api/auth/d1v/callback": "GET",
      "/api/auth/email/request": "POST",
      "/api/auth/email/verify": "POST",
      "/api/auth/logout": "POST",
    };
    if (!Object.hasOwn(routes, path)) return null;
    if (req.method !== routes[path])
      return fail("method_not_allowed", 405, { Allow: routes[path] });
    if (req.method === "POST" && req.headers.get("Origin") !== publicOrigin)
      return fail("wrong_origin", 403);
    // Provider availability is a pure read; SSR login and health checks must
    // not prune or otherwise mutate the shared database.
    if (path.endsWith("/options"))
      return json({ d1v: oidc.enabled, email: email.enabled });
    const now = clock();
    if (now >= nextPrune) {
      nextPrune = now + 300;
      await store.prune(now);
    }
    const session = getCookie(req, sessionName),
      flow = getCookie(req, flowName);
    if (path.endsWith("/logout")) {
      await store.revoke(db, session);
      if (flow)
        await db
          .prepare("DELETE FROM auth_flows WHERE key_hash=?")
          .run(digest(flow));
      return setCookie(
        setCookie(json({ ok: true }), sessionName, "", 0),
        flowName,
        "",
        0
      );
    }
    if (path.endsWith("/start")) {
      if (!oidc.enabled)
        return redirect(publicOrigin + "/login?error=d1v_unavailable");
      try {
        const result = await oidc.start(
          url.searchParams.get("returnTo"),
          flow,
          now
        );
        if (!result) return fail("rate_limited", 429, { "Retry-After": "60" });
        return setCookie(redirect(result.location), flowName, result.flow, 600);
      } catch {
        return redirect(publicOrigin + "/login?error=d1v_unavailable");
      }
    }
    if (path.endsWith("/callback")) {
      let res;
      try {
        if (!oidc.enabled) throw new Error("Disabled");
        const { token, returnTo } = await oidc.finish(
          url.searchParams,
          flow,
          session,
          now
        );
        res = setCookie(
          redirect(publicOrigin + returnTo),
          sessionName,
          token,
          SESSION_SECONDS
        );
      } catch {
        res = redirect(publicOrigin + "/login?error=d1v");
      }
      return setCookie(res, flowName, "", 0);
    }
    if (!email.enabled) return fail("not_configured", 503);
    const input = await jsonInput(req),
      address = normalizeEmail(input?.email);
    if (!address) return fail("invalid_input", 400);
    if (path.endsWith("/request")) {
      const result = await email.request(address, now);
      if (result === "limited")
        return fail("rate_limited", 429, { "Retry-After": "60" });
      if (result !== "accepted") return fail("temporarily_unavailable", 503);
      return json({ ok: true }, 202);
    }
    if (typeof input?.code !== "string" || !/^\d{6}$/.test(input.code))
      return fail("invalid_code", 401);
    const token = await email.verify(address, input.code, session, now);
    return token
      ? setCookie(json({ ok: true }), sessionName, token, SESSION_SECONDS)
      : fail("invalid_code", 401);
  }
  return {
    route,
    user: async (req) => store.readUser(getCookie(req, sessionName), clock()),
  };
}
