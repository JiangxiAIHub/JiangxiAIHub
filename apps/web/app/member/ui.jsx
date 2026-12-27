import React from "react";
import { Link } from "@remix-run/react";
import Icon from "../components/Icon";

export const labels = {
  overview: "概览",
  profile: "个人资料",
  events: "活动与共学",
  cities: "同城圈",
  people: "同行名录",
  projects: "项目与共创",
  resources: "学习资源",
  mine: "我的投稿",
};
export const glyphs = {
  overview: "compass",
  profile: "user",
  events: "calendar",
  cities: "map-pin",
  people: "users",
  projects: "rocket",
  resources: "book",
  mine: "file-text",
};
export const membershipText = {
  incomplete: "入会资料未完成",
  pending: "入会审核中",
  approved: "已通过入会审核",
  rejected: "入会审核未通过",
};
export const kindText = { event: "活动", collaboration: "共创提案" };
export const reviewText = {
  pending: "待审核",
  published: "已发布",
  rejected: "未通过",
};
export const navTo = (t, p = 0) =>
  t === "overview"
    ? "/workspace"
    : "/workspace?tab=" + encodeURIComponent(t) + (p ? "&page=" + p : "");
export function Flag({ status, children }) {
  return (
    <span className="ms-flag" data-state={status}>
      {children}
    </span>
  );
}
export function Message({ children, error = false, action }) {
  return (
    <div
      className={"ms-message" + (error ? " ms-error" : "")}
      role={error ? "alert" : "status"}
    >
      <Icon name={error ? "info" : "message-circle"} />
      <div>
        {children}
        {action}
      </div>
    </div>
  );
}
export function DataList({ rows, empty }) {
  return rows?.length ? (
    <ul className="ms-records">
      {rows.map((row) => (
        <li key={row.id}>
          {row.label && <small>{row.label}</small>}
          <strong>
            {row.href ? (
              <a href={row.href}>
                {row.title} <span aria-hidden="true">↗</span>
              </a>
            ) : (
              row.title
            )}
          </strong>
          {row.summary && <p>{row.summary}</p>}
        </li>
      ))}
    </ul>
  ) : (
    <Message>{empty}</Message>
  );
}
export function ScrollPages({ page, total, limit, tab }) {
  const pages = Math.ceil(total / limit);
  if (pages <= 1) return null;
  return (
    <nav className="ms-pages" aria-label="分页">
      {page > 1 && <Link to={navTo(tab, page - 1)}>上一页</Link>}
      <span>
        第 {page} / {pages} 页
      </span>
      {page < pages && <Link to={navTo(tab, page + 1)}>下一页</Link>}
    </nav>
  );
}
export function errorText(err) {
  if (err.status === 401) return "登录已过期。请重新登录后继续。";
  if (err.status === 403) return "当前账号没有此权限，请刷新查看最新状态。";
  if (err.status === 409) return "账号或记录已变更，请刷新确认当前状态。";
  if (err.status === 429) return "今天的投稿额度已用完，请稍后再试。";
  if (err.status === 422)
    return "内容不符合要求，请检查标题、城市、日期及正文字数。";
  return "暂时无法确认操作是否成功。请查看最新记录，或用相同内容重试。";
}
