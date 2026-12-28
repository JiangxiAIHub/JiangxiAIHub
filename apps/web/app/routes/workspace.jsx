import React, { useEffect, useRef, useState } from "react";
import { json, redirect } from "@remix-run/node";
import {
  Link,
  useLoaderData,
  useLocation,
  useNavigation,
  useRevalidator,
} from "@remix-run/react";
import { readSession } from "../lib/session.server";
import { requestAPI } from "../lib/api.server";
import { readCatalog } from "../member/catalog.server";
import PanelLoading from "../components/PanelLoading";
import { requestedPanel } from "../components/panel-navigation.mjs";
import Icon from "../components/Icon";
import Compose from "../member/Compose";
import ProfileSettings from "../member/ProfileSettings";
import {
  DataList,
  Flag,
  Message,
  ScrollPages,
  glyphs,
  kindText,
  labels,
  membershipText,
  navTo,
  reviewText,
} from "../member/ui";
import "../member/workspace.css";

const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export const headers = () => privateHeaders;
export const meta = () => [
  { title: "会员工作台 · 江西 AI 圈" },
  { name: "robots", content: "noindex,nofollow" },
];
const tabs = [...Object.keys(labels), "submit-event", "submit-collaboration"];
export const handle = { panelTabs: tabs };
const descriptions = {
  overview: "从这里参加社区活动，找到同行，跟进自己的投稿。",
  profile: "管理自己的入会信息、头像与个人主页。",
  events: "公开的活动、现场记录和社区成员发起的活动。",
  cities: "按城市查看已有记录与开放共建的同城圈。",
  people: "仅展示已公开的同行资料，不是注册会员通讯录。",
  projects: "查看社区实践方向，以及已获审核通过的共创提案。",
  resources: "浏览编辑整理的技术资讯与学习入口。",
  mine: "仅自己可见。投稿通过管理员审核后，才会出现在公开栏目。",
};
const limit = 8;
export async function loader({ request, context }) {
  const url = new URL(request.url),
    raw = url.searchParams.get("tab");
  const tab = tabs.includes(raw) ? raw : "overview";
  const page = Math.min(
    1000,
    Math.max(1, parseInt(url.searchParams.get("page"), 10) || 1)
  );
  const login = () =>
    redirect(
      "/login?returnTo=" + encodeURIComponent(url.pathname + url.search),
      { headers: privateHeaders }
    );
  const session = await readSession(request, context);
  if (!session.user?.id) return login();
  const id = session.user.id;
  // Public read-only projection and a separate account-bound API. Either may
  // fail independently. Never infer permission from a client role or CMS data.
  const cookie = request.headers.get("cookie");
  const [a, b, c] = await Promise.allSettled([
    requestAPI(
      "/api/member/submissions?limit=" +
        limit +
        "&offset=" +
        (tab === "mine" ? (page - 1) * limit : 0),
      {
        headers: { cookie, "X-Profile-Owner": id, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(7000),
      },
      context
    ),
    readCatalog(tab, context),
    tab === "profile"
      ? requestAPI(
          "/api/member/profile",
          {
            headers: {
              cookie,
              "X-Profile-Owner": id,
              Accept: "application/json",
            },
            redirect: "error",
            signal: AbortSignal.timeout(5000),
          },
          context
        )
      : null,
  ]);
  if (a.status === "fulfilled" && a.value.status === 401) return login();
  if (c.status === "fulfilled" && c.value?.status === 401) return login();
  let personal = null;
  if (c.status === "fulfilled" && c.value?.ok) {
    const body = await c.value.json();
    if (body.user?.id === id && body.preferences && body.profile)
      personal = body;
  }
  let own = null;
  if (a.status === "fulfilled" && a.value.ok) {
    const v = await a.value.json();
    if (Array.isArray(v.items))
      own = {
        membership: v.membership,
        canSubmit: v.canSubmit === true,
        total: v.total,
        items: tab === "mine" ? v.items : [],
      };
  }
  let catalog = b.status === "fulfilled" ? b.value : null;
  const total = catalog?.rows.length || 0;
  if (catalog)
    catalog = {
      ...catalog,
      rows: catalog.rows.slice((page - 1) * limit, page * limit),
      total,
    };
  return json(
    {
      id,
      personal,
      tab,
      page,
      own,
      catalog,
      catalogError: b.status === "rejected",
    },
    { headers: privateHeaders }
  );
}
const groups = [
  ["个人", ["overview", "profile", "mine"]],
  ["社区栏目", ["events", "cities", "people", "projects", "resources"]],
];
function Sidebar({ active }) {
  const disclosure = useRef(null),
    trigger = useRef(null);
  const { search } = useLocation();
  useEffect(() => {
    if (disclosure.current) disclosure.current.open = false;
  }, [search]);
  const list = (
    <>
      {groups.map(([group, ids]) => (
        <div className="ms-nav-group" key={group}>
          <p>{group}</p>
          {ids.map((id) => (
            <Link
              to={navTo(id)}
              preventScrollReset
              key={id}
              aria-current={active === id ? "page" : undefined}
              onClick={() => {
                if (disclosure.current) disclosure.current.open = false;
              }}
            >
              <Icon name={glyphs[id]} />
              <span>{labels[id]}</span>
            </Link>
          ))}
        </div>
      ))}
    </>
  );
  return (
    <aside className="ms-aside">
      <nav className="ms-desktop-nav" aria-label="会员栏目">
        {list}
      </nav>
      <details
        className="ms-mobile-nav"
        ref={disclosure}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            disclosure.current.open = false;
            trigger.current.focus();
          }
        }}
      >
        <summary ref={trigger}>
          <span>切换栏目</span>
          <strong>{labels[active]}</strong>
        </summary>
        <nav aria-label="会员栏目">{list}</nav>
      </details>
    </aside>
  );
}
function OwnPosts({ data, page }) {
  return (
    <>
      {data.items.length ? (
        <ul className="ms-records">
          {data.items.map((item) => (
            <li key={item.id}>
              <div className="ms-title-row">
                <small>
                  {kindText[item.kind]} · {item.city}
                </small>
                <Flag status={item.status}>{reviewText[item.status]}</Flag>
              </div>
              <strong>{item.title}</strong>
              <p>{item.summary}</p>
              {item.eventDate && <small>活动日期 · {item.eventDate}</small>}
            </li>
          ))}
        </ul>
      ) : (
        <Message>
          还没有投稿。想组织一场活动或找伙伴共创，可以从相应栏目提交。
        </Message>
      )}
      <ScrollPages total={data.total} page={page} limit={limit} tab="mine" />
    </>
  );
}
const postTab = (kind) => "/workspace?tab=submit-" + kind;
export default function Workspace() {
  const { id, personal, tab, page, own, catalog, catalogError } =
    useLoaderData();
  const navigation = useNavigation(),
    revalidator = useRevalidator();
  const location = useLocation();
  const pending = requestedPanel(location, navigation, tabs);
  const displayTab = pending?.tab || tab;
  const compose = tab.startsWith("submit-");
  const kind = compose
    ? tab.slice(7)
    : tab === "events"
    ? "event"
    : tab === "projects"
    ? "collaboration"
    : null;
  const active =
    displayTab === "submit-event"
      ? "events"
      : displayTab === "submit-collaboration"
      ? "projects"
      : displayTab;
  const displayCompose = displayTab.startsWith("submit-");
  const title = displayCompose
    ? displayTab === "submit-event"
      ? "投稿活动"
      : "提交共创提案"
    : labels[displayTab];
  const heading = useRef(null),
    last = useRef(tab + "/" + page);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  useEffect(() => {
    const key = tab + "/" + page;
    if (last.current !== key) {
      last.current = key;
      heading.current?.focus({ preventScroll: true });
    }
  }, [tab, page]);
  const busy = navigation.state !== "idle" || revalidator.state === "loading";
  const reload = (
    <button
      type="button"
      className="ms-text-button"
      disabled={busy}
      onClick={() => revalidator.revalidate()}
    >
      {busy ? "正在重试…" : "重新加载"}
    </button>
  );
  const submitLabel = kind === "event" ? "投稿活动" : "提交共创提案";
  return (
    <main
      id="main-content"
      className="ms-workspace"
      data-ready={ready ? "true" : undefined}
    >
      <div className="ms-frame">
        <Sidebar active={active} />
        <section className="ms-panel">
          <div className="ms-panel-head">
            <div>
              <p className="ms-kicker">
                {displayCompose
                  ? "社区投稿"
                  : ["overview", "mine", "profile"].includes(displayTab)
                  ? "我的空间"
                  : "探索社区"}
              </p>
              <h1 tabIndex={-1} ref={heading}>
                {title}
              </h1>
              <p>
                {displayCompose
                  ? "让其他成员了解你的计划。提交后由社区管理员审核。"
                  : descriptions[displayTab]}
              </p>
            </div>
            {!pending && !compose && kind && own?.canSubmit && (
              <Link className="ms-primary" to={postTab(kind)}>
                {submitLabel} <span aria-hidden="true">↗</span>
              </Link>
            )}
          </div>
          {pending && <PanelLoading withHeading={false} title={title} />}
          <div hidden={Boolean(pending)} aria-busy={busy || undefined}>
            {!own && tab !== "profile" && (
              <Message error action={reload}>
                暂时读不到你的会员状态和投稿，公开栏目仍可浏览。
              </Message>
            )}
            {compose ? (
              own?.canSubmit ? (
                <Compose key={id + kind} ownerId={id} kind={kind} />
              ) : (
                own && (
                  <Message>
                    {membershipText[own.membership]}。通过入会审核后即可投稿。{" "}
                    <Link to={navTo(active)}>返回栏目</Link>
                  </Message>
                )
              )
            ) : null}
            {tab === "overview" && (
              <>
                <div className="ms-metrics">
                  <div>
                    <Icon name="shield-check" />
                    <small>会员状态</small>
                    <strong>
                      {membershipText[own?.membership] || "暂时不可用"}
                    </strong>
                  </div>
                  <Link to={navTo("mine")}>
                    <Icon name="file-text" />
                    <small>我的投稿</small>
                    <strong>{own ? own.total + " 篇" : "暂时不可用"}</strong>
                  </Link>
                </div>
                <h2 className="ms-subtitle">从这里开始</h2>
                <div className="ms-shortcuts">
                  {["events", "cities", "people", "projects", "resources"].map(
                    (k) => (
                      <Link key={k} to={navTo(k)}>
                        <Icon name={glyphs[k]} />
                        <strong>{labels[k]}</strong>
                        <span aria-hidden="true">→</span>
                      </Link>
                    )
                  )}
                </div>
              </>
            )}
            {tab === "profile" &&
              (personal ? (
                <ProfileSettings
                  key={id}
                  initial={personal}
                  ownerId={id}
                  onSaved={() => revalidator.revalidate()}
                />
              ) : (
                <Message error action={reload}>
                  暂时读不到个人资料，请稍后重试。
                </Message>
              ))}
            {tab === "mine" && own && <OwnPosts data={own} page={page} />}
            {catalogError && (
              <Message error action={reload}>
                栏目资料暂时未能加载。
              </Message>
            )}
            {catalog && (
              <>
                {kind && own && !own.canSubmit && (
                  <p className="ms-hint">
                    <Icon name="lock" />
                    {membershipText[own.membership]} ·
                    可以浏览，通过审核后可投稿。
                  </p>
                )}
                <DataList
                  rows={catalog.rows}
                  empty="这个栏目暂时还没有公开条目。"
                />
                <ScrollPages
                  total={catalog.total}
                  page={page}
                  limit={limit}
                  tab={tab}
                />
                <a href={catalog.path} className="ms-source">
                  浏览完整公开栏目 <span aria-hidden="true">↗</span>
                </a>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
