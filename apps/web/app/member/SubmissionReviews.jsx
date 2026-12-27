import React, { useEffect, useRef, useState } from "react";
import { api } from "../onboarding/model.mjs";
import { errorText, Flag, kindText, Message, reviewText } from "./ui";
const limit = 12;
export default function SubmissionReviews({ ownerId }) {
  const [status, setStatus] = useState("pending"),
    [page, setPage] = useState(1),
    [refresh, setRefresh] = useState(0);
  const [data, setData] = useState(null),
    [loadErr, setLoadErr] = useState(""),
    [notice, setNotice] = useState(""),
    [err, setErr] = useState(""),
    [blocked, setBlocked] = useState(false);
  const [selected, select] = useState(null),
    [saving, setSaving] = useState(false);
  const busy = useRef(false),
    live = useRef(true),
    confirm = useRef(null),
    origin = useRef(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    setData(null);
    setLoadErr("");
    select(null);
    api(
      "/api/admin/submissions?limit=" +
        limit +
        "&offset=" +
        (page - 1) * limit +
        (status ? "&status=" + status : ""),
      { signal: controller.signal, headers: { "X-Profile-Owner": ownerId } }
    )
      .then((v) => {
        if (!controller.signal.aborted) setData(v);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          if (
            e.status === 401 ||
            e.status === 403 ||
            e.data?.error === "account_changed"
          )
            setBlocked(true);
          setLoadErr(errorText(e));
        }
      });
    return () => controller.abort();
  }, [ownerId, page, status, refresh, blocked]);
  useEffect(() => {
    if (selected) confirm.current?.focus({ preventScroll: true });
  }, [selected]);
  async function decide() {
    if (busy.current || !selected) return;
    busy.current = true;
    setSaving(true);
    setErr("");
    setNotice("");
    const { item, decision } = selected;
    try {
      await api(
        "/api/admin/submissions/" + encodeURIComponent(item.id) + "/review",
        {
          method: "POST",
          headers: {
            "X-Profile-Owner": ownerId,
            "If-Match": '"' + item.revision + '"',
          },
          body: { decision, confirm: true },
        }
      );
      if (live.current) {
        setNotice(
          decision === "publish"
            ? "审核完成，投稿已加入公开栏目。"
            : "已退回此投稿，内容未发布。"
        );
        select(null);
        setPage(1);
        setRefresh((x) => x + 1);
      }
    } catch (e) {
      if (live.current) {
        if (
          e.status === 401 ||
          e.status === 403 ||
          e.data?.error === "account_changed"
        ) {
          setBlocked(true);
          setData(null);
          select(null);
        }
        if (e.status === 409) {
          select(null);
          setRefresh((x) => x + 1);
        }
        setErr(errorText(e));
      }
    } finally {
      busy.current = false;
      if (live.current) setSaving(false);
    }
  }
  if (blocked) return <Message error>管理权限已失效。请重新登录。</Message>;
  return (
    <section className="ms-review" aria-labelledby="ms-review-title">
      <div className="jx-admin-heading">
        <div>
          <p className="ms-kicker">社区内容</p>
          <h1 id="ms-review-title">投稿审核</h1>
          <p>
            审核会员提交的活动和共创提案。确认发布后，对应社区栏目将公开这份内容。
          </p>
        </div>
      </div>
      <label className="ms-filter">
        审核状态{" "}
        <select
          value={status}
          disabled={saving}
          onChange={(e) => {
            setData(null);
            setStatus(e.target.value);
            setPage(1);
            setErr("");
            setNotice("");
          }}
        >
          <option value="pending">待审核</option>
          <option value="published">已发布</option>
          <option value="rejected">已退回</option>
          <option value="">全部</option>
        </select>
      </label>
      {notice && <Message>{notice}</Message>}
      {err && <Message error>{err}</Message>}
      {loadErr ? (
        <Message
          error
          action={
            <button
              className="ms-text-button"
              onClick={() => setRefresh((x) => x + 1)}
            >
              重新加载
            </button>
          }
        >
          {loadErr}
        </Message>
      ) : !data ? (
        <p role="status">正在读取投稿…</p>
      ) : !data.items.length ? (
        <Message>这个状态下还没有投稿。</Message>
      ) : (
        <>
          <ul className="ms-records">
            {data.items.map((item) => (
              <li key={item.id}>
                <div className="ms-title-row">
                  <small>
                    {kindText[item.kind]} · {item.city}
                    {item.eventDate ? " · " + item.eventDate : ""}
                  </small>
                  <Flag status={item.status}>{reviewText[item.status]}</Flag>
                </div>
                <strong>{item.title}</strong>
                <p>{item.summary}</p>
                {item.status === "pending" &&
                  (selected?.item.id === item.id ? (
                    <div className="ms-confirm">
                      <p ref={confirm} tabIndex={-1}>
                        {selected.decision === "publish"
                          ? "确认公开「" +
                            item.title +
                            "」？内容将对所有访客可见。"
                          : "确认退回「" + item.title + "」？内容不会公开。"}
                      </p>
                      <div>
                        <button
                          type="button"
                          className="ms-primary"
                          onClick={decide}
                          disabled={saving}
                        >
                          {saving
                            ? "正在保存…"
                            : selected.decision === "publish"
                            ? "确认发布"
                            : "确认退回"}
                        </button>
                        <button
                          type="button"
                          className="ms-secondary"
                          disabled={saving}
                          onClick={() => {
                            select(null);
                            requestAnimationFrame(() =>
                              document.getElementById(origin.current)?.focus()
                            );
                          }}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="ms-review-actions">
                      {[
                        ["publish", "发布"],
                        ["reject", "退回"],
                      ].map(([decision, label]) => (
                        <button
                          key={decision}
                          id={"ms-review-" + item.id + "-" + decision}
                          className={
                            decision === "publish"
                              ? "ms-primary"
                              : "ms-secondary"
                          }
                          type="button"
                          disabled={saving}
                          onClick={(e) => {
                            origin.current = e.currentTarget.id;
                            select({ item, decision });
                            setErr("");
                            setNotice("");
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  ))}
              </li>
            ))}
          </ul>
          {data.total > limit && (
            <div className="ms-pages">
              <button
                disabled={page === 1 || saving}
                onClick={() => setPage((p) => p - 1)}
              >
                上一页
              </button>
              <span>第 {page} 页</span>
              <button
                disabled={page * limit >= data.total || saving}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
