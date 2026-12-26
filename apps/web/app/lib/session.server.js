import { requestAPI } from "./api.server.js";
export async function readSession(request, context) {
  const cookie = request.headers.get("cookie");
  if (!cookie) return { user: null, profile: null };
  const response = await requestAPI("/api/me", {
    headers: { cookie },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  }, context);
  if (!response.ok)
    throw new Response("账号服务暂时不可用，请稍后重试。", { status: 503 });
  return response.json();
}
