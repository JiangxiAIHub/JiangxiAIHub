import { redirect } from "@remix-run/node";
import { readSession } from "../lib/session.server";
import { safeReturn } from "../onboarding/model.mjs";
export { default } from "../onboarding/Login";
export const meta = () => [
  { title: "登录 · 江西 AI 社区" },
  { name: "robots", content: "noindex,nofollow" },
];
export const loader = async ({ request, context }) =>
  (await readSession(request, context)).user
    ? redirect(safeReturn(new URL(request.url).searchParams.get("returnTo")))
    : null;
