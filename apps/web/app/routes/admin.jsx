import React, { useEffect, useRef, useState } from "react";
import { json, redirect } from "@remix-run/node";
import {
  Link,
  useLoaderData,
  useLocation,
  useNavigate,
  useNavigation,
} from "@remix-run/react";
import { requestAPI } from "../lib/api.server.js";
import { api } from "../onboarding/model.mjs";
import { AppearanceSelect } from "../components/Appearance";
import { BrandIdentity } from "../components/BrandIdentity";
import SubmissionReviews from "../member/SubmissionReviews";
import "../member/workspace.css";
import PanelLoading from "../components/PanelLoading";
import { requestedPanel } from "../components/panel-navigation.mjs";
import Members from "../admin/Members.jsx";
import ContentConsole from "../admin/ContentConsole.jsx";
import "../admin/admin.css";
import "../admin/workspace.css";

const tabs = [
  ["members", "成员管理", "审核与入会资料"],
  ["submissions", "社区投稿", "审核活动与共创提案"],
  ["content", "内容栏目", "页面内容与栏目"],
  ["config", "站点配置", "导航、品牌与页脚"],
  ["media", "媒体资源", "图片与素材"],
  ["migration", "数据导入", "初始化与迁移"],
];
export const handle = { panelTabs: tabs.map(([id]) => id) };
const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export const headers = () => privateHeaders;
const icons = {
  submissions: "M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M8 15l2.5 2 5-5",
  members:
    "M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 10.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6M20 19v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.6a3 3 0 0 1 0 5.8",
  content: "M4 5h16M4 10h16M4 15h10M4 20h7",
  config:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 9h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 2",
  media:
    "M4 5h16v14H4zM4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 18M15.5 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3",
  migration: "M12 3v12M7 10l5 5 5-5M5 21h14",
};
function TabIcon({ id }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={icons[id]} />
    </svg>
  );
}

export const meta = () => [
  { title: "管理后台 · 江西 AI 圈" },
  { name: "robots", content: "noindex,nofollow" },
];
export async function loader({ request, context }) {
  const cookie = request.headers.get("cookie");
  const login = () => {
    const url = new URL(request.url);
    return redirect(
      "/login?returnTo=" + encodeURIComponent(url.pathname + url.search),
      { headers: privateHeaders }
    );
  };
  if (!cookie) return login();
  let response;
  try {
    response = await requestAPI(
      "/api/admin/session",
      {
        headers: { cookie, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
      context
    );
  } catch {
    throw new Response("管理服务暂时不可用。", {
      status: 503,
      headers: privateHeaders,
    });
  }
  if (response.status === 401) return login();
  if (response.status === 403)
    return json(
      { authorized: false },
      { status: 403, headers: privateHeaders }
    );
  if (!response.ok)
    throw new Response("管理服务暂时不可用。", {
      status: 503,
      headers: privateHeaders,
    });
  const data = await response.json();
  if (data.admin !== true || typeof data.user?.id !== "string")
    return json(
      { authorized: false },
      { status: 403, headers: privateHeaders }
    );
  const candidate = new URL(request.url).searchParams.get("tab");
  const tab = tabs.some(([k]) => k === candidate) ? candidate : "members";
  return json(
    {
      authorized: true,
      user: { id: data.user.id, displayName: data.user.displayName },
      tab,
    },
    { headers: privateHeaders }
  );
}
export default function Admin() {
  const data = useLoaderData();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const location = useLocation();
  const pending = requestedPanel(location, navigation, handle.panelTabs);
  const panelRef = useRef(null),
    previousTab = useRef(data.tab);
  useEffect(() => {
    const changed = previousTab.current !== data.tab;
    previousTab.current = data.tab;
    // Move focus only after commit; do not steal it from other active controls.
    if (
      changed &&
      data.authorized &&
      (document.activeElement === document.body ||
        document.activeElement?.closest(".jx-admin-sidebar"))
    )
      panelRef.current?.focus({ preventScroll: true });
  }, [data.authorized, data.tab]);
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
  const active = pending?.tab || tab;
  const target = tabs.find(([id]) => id === active);
  return (
    <div className="jx-admin jx-workspace">
      <header className="jx-admin-top">
        <div className="jx-admin-brand">
          <a href="/">
            <BrandIdentity />
          </a>
          <span>管理后台</span>
        </div>
        <div>
          <span className="jx-admin-ident">
            已验证管理员{user.displayName ? " · " + user.displayName : ""}
          </span>
          <AppearanceSelect />
          <a href="/workspace">会员工作台</a>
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
                aria-current={active === id ? "page" : undefined}
                data-pending={pending?.tab === id || undefined}
              >
                <TabIcon id={id} />
                <span>{label}</span>
                <small>{desc}</small>
              </Link>
            ))}
          </nav>
          <div className="jx-admin-privacy">所有管理操作由服务端验证权限。</div>
        </aside>
        <main
          className="jx-admin-main"
          id="main-content"
          tabIndex={-1}
          ref={panelRef}
          aria-label={target[1]}
        >
          {pending && (
            <PanelLoading title={target[1]} description={target[2]} />
          )}
          {/* Preserve unsaved CMS drafts across sibling views and cancelled loads.
              Hide the old view entirely while its replacement is being authorized. */}
          <div hidden={Boolean(pending)} aria-busy={pending ? true : undefined}>
            {tab === "members" ? (
              <Members key={user.id} ownerId={user.id} />
            ) : tab === "submissions" ? (
              <SubmissionReviews key={user.id} ownerId={user.id} />
            ) : (
              <ContentConsole
                key={user.id}
                tab={tab}
                ownerId={user.id}
                onTab={(id) => navigate("/admin?tab=" + encodeURIComponent(id))}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
function locationAssign(url) {
  window.location.assign(url);
}
