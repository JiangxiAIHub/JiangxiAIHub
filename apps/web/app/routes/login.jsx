import { json, redirect } from "@remix-run/node";
import { requestAPI } from "../lib/api.server.js";
import { readSession } from "../lib/session.server";
import { safeReturn } from "../onboarding/model.mjs";
export { default } from "../onboarding/Login";
export const meta = () => [
  { title: "登录 · 江西 AI 社区" },
  { name: "robots", content: "noindex,nofollow" },
];
const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export const loader = async ({ request, context }) => {
  if ((await readSession(request, context)).user)
    return redirect(safeReturn(new URL(request.url).searchParams.get("returnTo")), { headers: privateHeaders });
  // The server and first browser render agree. Never briefly display a sign-in
  // option the provider has not confirmed (e.g. a new OAuth callback).
  let options = { d1v: false, email: false };
  try {
    const response = await requestAPI("/api/auth/options", {
      headers: { Accept: "application/json" }, redirect: "error",
      signal: AbortSignal.timeout(5000),
    }, context);
    if (response.ok) {
      const data = await response.json();
      options = { d1v: data.d1v === true, email: data.email === true };
    }
  } catch {}
  return json({ options }, { headers: privateHeaders });
};
