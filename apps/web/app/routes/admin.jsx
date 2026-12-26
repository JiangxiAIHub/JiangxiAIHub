import React, { useState } from "react";
import { json, redirect } from "@remix-run/node";
import { Link, useLoaderData, useNavigate } from "@remix-run/react";
import { requestAPI } from "../lib/api.server.js";
import { api } from "../onboarding/model.mjs";
import Members from "../admin/Members.jsx";
import ContentConsole from "../admin/ContentConsole.jsx";
import "../admin/admin.css";

const tabs = [
  ["members", "成员管理", "审核与入会资料"],
  ["content", "内容栏目", "页面内容与栏目"],
  ["config", "站点配置", "导航、品牌与页脚"],
  ["media", "媒体资源", "图片与素材"],
  ["migration", "数据导入", "初始化与迁移"],
];
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export const meta = () => [
  { title: "管理后台 · 江西 AI 圈" },
  { name: "robots", content: "noindex,nofollow" },
];
export async function loader({ request }) {
  const cookie = request.headers.get("cookie");
  const login = () => redirect("/login?returnTo=%2Fadmin", { headers });
  if (!cookie) return login();
  let response;
  try {
    response = await requestAPI("/api/admin/session", {
      headers: { cookie, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new Response("管理服务暂时不可用。", { status: 503, headers });
  }
  if (response.status === 401) return login();
  if (response.status === 403)
    return json({ authorized: false }, { status: 403, headers });
  if (!response.ok)
    throw new Response("管理服务暂时不可用。", { status: 503, headers });
  const data = await response.json();
  if (data.admin !== true || typeof data.user?.id !== "string")
    return json({ authorized: false }, { status: 403, headers });
  const candidate = new URL(request.url).searchParams.get("tab");
  const tab = tabs.some(([k]) => k === candidate) ? candidate : "members";
  return json(
    {
      authorized: true,
      user: { id: data.user.id, displayName: data.user.displayName },
      tab,
    },
    { headers }
  );
}
export default function Admin() {
  const data = useLoaderData();
  const navigate = useNavigate();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function logout() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/logout", { method: "POST", body: {} });
      locationAssign("/login");
    } catch {
      setError("退出登录失败，请重试。");
      setBusy(false);
    }
  }
  if (!data.authorized)
    return (
      <main className="jx-denied" id="main-content">
        <div>
          <p>江西 AI 圈 · 权限保护</p>
          <h1>无权访问管理后台</h1>
          <p>此区域仅向已验证的站点管理员开放。</p>
          <a href="/">返回社区首页</a>
        </div>
      </main>
    );
  const { user, tab } = data;
  return (
    <div className="jx-admin">
      <header className="jx-admin-top">
        <div className="jx-admin-brand">
          <a href="/">江西 AI 圈</a>
          <span>管理后台</span>
        </div>
        <div>
          <span className="jx-admin-ident">已验证管理员</span>
          <a href="/">社区首页</a>
          <button
            type="button"
            className="jx-admin-subtle"
            disabled={busy}
            onClick={logout}
          >
            {busy ? "退出中…" : "退出登录"}
          </button>
        </div>
        {error && (
          <p role="alert" className="jx-admin-error">
            {error}
          </p>
        )}
      </header>
      <div className="jx-admin-grid">
        <aside className="jx-admin-sidebar">
          <nav aria-label="后台栏目">
            <p>工作台</p>
            {tabs.map(([id, label, desc]) => (
              <Link
                key={id}
                to={"/admin?tab=" + id}
                preventScrollReset
                aria-current={tab === id ? "page" : undefined}
              >
                <span>{label}</span>
                <small>{desc}</small>
              </Link>
            ))}
          </nav>
          <div className="jx-admin-privacy">所有管理操作由服务端验证权限。</div>
        </aside>
        <main className="jx-admin-main" id="main-content">
          {tab === "members" ? (
            <Members key={user.id} ownerId={user.id} />
          ) : (
            <ContentConsole
              key={user.id}
              tab={tab}
              ownerId={user.id}
              onTab={(id) => navigate("/admin?tab=" + encodeURIComponent(id))}
            />
          )}
        </main>
      </div>
    </div>
  );
}
function locationAssign(url) {
  window.location.assign(url);
}
