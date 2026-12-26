import { Link } from "@remix-run/react";
import { useState } from "react";
import { safeHref } from "./safe-attributes";
import { Icon } from "../components/Icon";
import type { NewsRecord } from "./content-model";

const filters = [
  ["all", "全部记录"],
  ["wechat", "实战笔记"],
  ["media", "外界见闻"],
] as const;
export function NewsList({ news }: { news: NewsRecord[] }) {
  const [filter, setFilter] = useState<string>("all");
  const [didFilter, setDidFilter] = useState(false);
  const visible = news.filter((n) => filter === "all" || n.type === filter);
  return (
    <>
      <div
        className="news-type-tabs"
        id="newsTypeTabs"
        role="group"
        aria-label="记录筛选"
      >
        {filters.map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === filter}
            className={`news-type-tab${key === filter ? " active" : ""}`}
            data-type-filter={key}
            onClick={() => {
              setDidFilter(true);
              setFilter(key);
            }}
          >
            {label} (
            {key === "all"
              ? news.length
              : news.filter((n) => n.type === key).length}
            )
          </button>
        ))}
      </div>
      <p className="jx-result-count" role="status">
        <span
          key={filter}
          className={didFilter ? "jx-filter-receipt" : undefined}
        >
          共 {visible.length} 条记录
        </span>
      </p>
      <div className="news-timeline" id="newsTimeline">
        {visible.map((n) => {
          const card = (
            <>
              <div className="news-card-head">
                <time
                  className="news-date"
                  dateTime={n.date.replaceAll(".", "-")}
                >
                  <Icon name="calendar" />
                  {n.date}
                </time>
                <span className={`news-badge news-badge-${n.type}`}>
                  <Icon name={n.type === "wechat" ? "pen" : "globe"} />
                  {n.type === "wechat" ? "实战笔记" : "外界见闻"}
                </span>
                <span className="news-source">
                  <Icon name="newspaper" />
                  {n.source}
                </span>
                {n.featured && <span className="news-featured-tag">推荐</span>}
              </div>
              <h3 className="news-title">{n.title}</h3>
              {n.summary && <p className="news-summary">{n.summary}</p>}
              <span className="news-link">{n.label}</span>
            </>
          );
          return (
            <article
              className={`news-item${n.featured ? " featured" : ""}`}
              key={n.id}
              data-type={n.type}
              data-category={n.category}
              data-news-id={n.id}
            >
              <div className="news-dot" aria-hidden="true" />
              {!safeHref(n.url) ? (
                <div className="news-card">
                  <h3 className="news-title">原始记录暂缺</h3>
                  <p className="news-summary">
                    该历史条目未保留标题或来源链接（{n.id}）。
                  </p>
                </div>
              ) : n.url.startsWith("/") ? (
                <Link className="news-card" to={n.url}>
                  {card}
                </Link>
              ) : (
                <a
                  className="news-card"
                  href={n.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {card}
                </a>
              )}
            </article>
          );
        })}
      </div>
      {!visible.length && (
        <p className="news-empty" role="status">
          该分类暂时没有记录
        </p>
      )}
    </>
  );
}
