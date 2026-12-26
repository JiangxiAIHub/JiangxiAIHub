import React, { useEffect, useRef, useState } from "react";
import { api, ROLES } from "../onboarding/model.mjs";
import AdminRoles from "./AdminRoles.jsx";

const statusNames = {
  incomplete: "未完成",
  pending: "待审核",
  approved: "已通过",
  rejected: "未通过",
};
const roleNames = Object.fromEntries(ROLES.map(([id, label]) => [id, label]));
const limit = 30;
function statusLabel(status) {
  return statusNames[status] ?? "未知";
}
function Badge({ status }) {
  return (
    <span className="jx-admin-badge" data-status={status}>
      {statusLabel(status)}
    </span>
  );
}
function personName(member) {
  return member?.profile?.nickname || member?.displayName || "尚未填写";
}
function failure(e) {
  return e.status === 409
    ? "审核状态已变更。重新载入最新资料后再试。"
    : e.status === 422
      ? "服务器未接受此审核操作，请检查资料状态。"
      : "暂时无法读取或保存，稍后重试。";
}
function forbidden(e) {
  return (
    e.status === 401 || e.status === 403 || e.data?.error === "account_changed"
  );
}
function dateText(raw) {
  if (!raw) return "—";
  const d = new Date(raw);
  return Number.isFinite(+d)
    ? d.toLocaleString("zh-CN", { hour12: false })
    : "—";
}

export default function Members({ ownerId }) {
  const [query, setQuery] = useState(""),
    [applied, setApplied] = useState(""),
    [status, setStatus] = useState(""),
    [offset, setOffset] = useState(0);
  const [result, setResult] = useState(null),
    [selection, setSelection] = useState(null),
    [member, setMember] = useState(null);
  const [error, setError] = useState(""),
    [detailError, setDetailError] = useState(""),
    [loading, setLoading] = useState(true),
    [detailLoading, setDetailLoading] = useState(false);
  const [signal, setSignal] = useState(0),
    [selectedStatus, setSelectedStatus] = useState(""),
    [confirm, setConfirm] = useState(false),
    [saving, setSaving] = useState(false),
    [reviewMessage, setReviewMessage] = useState("");
  const [denied, setDenied] = useState(false);
  const live = useRef(false),
    pending = useRef(false),
    selectionRef = useRef(null),
    lastRequest = useRef(0);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  function accessLost() {
    setDenied(true);
    setResult(null);
    setMember(null);
    setSelection(null);
    setConfirm(false);
    setReviewMessage("");
  }
  useEffect(() => {
    if (denied) return;
    const controller = new AbortController();
    let fresh = true;
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    if (applied) params.set("query", applied);
    if (status) params.set("status", status);
    setLoading(true);
    setError("");
    api("/api/admin/members?" + params, {
      signal: controller.signal,
      headers: { "X-Profile-Owner": ownerId },
    })
      .then((data) => {
        if (fresh) setResult(data);
      })
      .catch((e) => {
        if (!fresh || e.name === "AbortError") return;
        if (forbidden(e)) accessLost();
        else {
          setResult(null);
          setError(failure(e));
        }
      })
      .finally(() => {
        if (fresh) setLoading(false);
      });
    return () => {
      fresh = false;
      controller.abort();
    };
  }, [ownerId, applied, status, offset, signal, denied]);
  useEffect(() => {
    if (!selection || denied) {
      setMember(null);
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    let fresh = true;
    const req = ++lastRequest.current;
    setMember(null);
    setDetailLoading(true);
    setDetailError("");
    setConfirm(false);
    api("/api/admin/members/" + encodeURIComponent(selection), {
      signal: controller.signal,
      headers: { "X-Profile-Owner": ownerId },
    })
      .then((data) => {
        if (fresh && lastRequest.current === req) {
          setMember(data.member);
          setSelectedStatus(data.member?.status || "");
        }
      })
      .catch((e) => {
        if (!fresh || e.name === "AbortError") return;
        if (forbidden(e)) accessLost();
        else setDetailError(failure(e));
        if (e.status === 409) setMember(null);
      })
      .finally(() => {
        if (fresh && lastRequest.current === req) setDetailLoading(false);
      });
    return () => {
      fresh = false;
      controller.abort();
    };
  }, [selection, signal, denied, ownerId]);
  // A switch between browser tabs or restored history must refresh current permissions.
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === "visible" && !pending.current) {
        setResult(null);
        setMember(null);
        setConfirm(false);
        setSignal((s) => s + 1);
      }
    }
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  function closeDetail() {
    if (pending.current) return;
    selectionRef.current = null;
    setSelection(null);
    setMember(null);
    setConfirm(false);
    setReviewMessage("");
  }
  function openDetail(id) {
    if (pending.current) return;
    if (selection === id) {
      document.getElementById("jx-member-detail-title")?.focus();
      return;
    }
    selectionRef.current = id;
    setMember(null);
    setDetailError("");
    setReviewMessage("");
    setSelection(id);
    setConfirm(false);
    requestAnimationFrame(() =>
      document.getElementById("jx-member-detail-title")?.focus()
    );
  }
  function setFilter(value) {
    if (pending.current) return;
    closeDetail();
    setResult(null);
    setStatus(value);
    setOffset(0);
  }
  function changePage(next) {
    if (pending.current) return;
    closeDetail();
    setResult(null);
    setOffset(next);
  }
  function search(e) {
    e.preventDefault();
    if (pending.current) return;
    closeDetail();
    const val = query.trim();
    if (val !== applied || offset !== 0) setResult(null);
    setApplied(val);
    setOffset(0);
  }
  async function review() {
    if (
      pending.current ||
      !confirm ||
      !member?.profile?.completed ||
      member.status === selectedStatus ||
      !["pending", "approved", "rejected"].includes(selectedStatus) ||
      !Number.isSafeInteger(member.reviewRevision)
    )
      return;
    const id = member.id,
      target = selectedStatus;
    pending.current = true;
    setSaving(true);
    setDetailError("");
    setReviewMessage("");
    try {
      const data = await api("/api/admin/members/" + encodeURIComponent(id), {
        method: "PATCH",
        body: { status: target, confirm: true },
        headers: {
          "If-Match": '"' + member.reviewRevision + '"',
          "X-Profile-Owner": ownerId,
        },
      });
      if (!live.current) return;
      setConfirm(false);
      if (selectionRef.current === id && data.member) {
        setMember(data.member);
        setSelectedStatus(data.member.status);
      }
      // Read canonical result again; the list may have a status filter.
      if (selectionRef.current === id) setReviewMessage("审核状态已更新。");
      setSignal((n) => n + 1);
    } catch (e) {
      if (!live.current) return;
      setConfirm(false);
      if (forbidden(e)) accessLost();
      else {
        setDetailError(failure(e));
        if (e.status === 409) setMember(null);
      }
    } finally {
      pending.current = false;
      if (live.current) setSaving(false);
    }
  }
  if (denied)
    return (
      <section className="jx-admin-card">
        <h1>管理权限已失效</h1>
        <p>私有资料已清除，请重新验证登录状态。</p>
        <a className="jx-admin-button" href="/admin">
          重新验证
        </a>
      </section>
    );
  const pageItems = result?.members || [],
    total = result?.total ?? 0,
    pageCount = Math.max(1, Math.ceil(total / limit));
  return (
    <section className="jx-members">
      <div className="jx-admin-heading">
        <div>
          <p>社区运营 / 成员</p>
          <h1>成员管理</h1>
          <p>核对入会资料，按家乡与身份连接同行。以下信息不在公开站点展示。</p>
        </div>
        <button
          type="button"
          disabled={loading || saving}
          onClick={() => setSignal((s) => s + 1)}
        >
          刷新数据
        </button>
      </div>
      <div className="jx-admin-card jx-member-list">
        <form className="jx-admin-filter" onSubmit={search}>
          <label htmlFor="jx-member-query">搜索称呼或家乡</label>
          <div>
            <input
              id="jx-member-query"
              maxLength={100}
              value={query}
              placeholder="例如：宜春"
              onChange={(e) => setQuery(e.target.value)}
              disabled={saving}
            />
            <button type="submit" disabled={saving}>
              搜索
            </button>
          </div>
          <label htmlFor="jx-member-status">筛选审核状态</label>
          <select
            id="jx-member-status"
            value={status}
            onChange={(e) => setFilter(e.target.value)}
            disabled={saving}
          >
            <option value="">全部状态</option>
            {Object.entries(statusNames).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </form>
        <div className="jx-member-summary" role="status">
          {loading ? "正在加载成员…" : "共 " + total + " 名成员"}
        </div>
        {error && (
          <p className="jx-admin-error" role="alert">
            {error}{" "}
            <button type="button" onClick={() => setSignal((n) => n + 1)}>
              重试
            </button>
          </p>
        )}
        {!loading && !error && pageItems.length === 0 ? (
          <p className="jx-admin-empty">暂无符合条件的成员。</p>
        ) : (
          pageItems.length > 0 && (
            <div className="jx-member-scroll">
              <table>
                <caption className="jx-sr-only">入会成员资料</caption>
                <thead>
                  <tr>
                    <th scope="col">称呼</th>
                    <th scope="col">家乡</th>
                    <th scope="col">身份</th>
                    <th scope="col">审核状态</th>
                    <th scope="col">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((row) => (
                    <tr key={row.id} data-selected={row.id === selection}>
                      <th scope="row">{personName(row)}</th>
                      <td>{row.profile?.hometown || "—"}</td>
                      <td>
                        {(row.profile?.roles || [])
                          .map((r) => roleNames[r] || r)
                          .join("、") || "—"}
                      </td>
                      <td>
                        <Badge status={row.status} />
                      </td>
                      <td>
                        <button
                          disabled={saving}
                          className="jx-admin-subtle"
                          type="button"
                          aria-label={"查看 " + personName(row) + " 的资料"}
                          onClick={() => openDetail(row.id)}
                        >
                          查看资料
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <div className="jx-admin-pagination">
          <button
            type="button"
            disabled={offset === 0 || loading || saving}
            onClick={() => changePage(Math.max(0, offset - limit))}
          >
            上一页
          </button>
          <span>
            第 {Math.floor(offset / limit) + 1} / {pageCount} 页
          </span>
          <button
            type="button"
            disabled={offset + limit >= total || loading || saving}
            onClick={() => changePage(offset + limit)}
          >
            下一页
          </button>
        </div>
      </div>
      {selection && (
        <div className="jx-admin-card jx-member-detail" aria-live="polite">
          <div className="jx-member-detail-head">
            <h2 id="jx-member-detail-title" tabIndex={-1}>
              {member ? personName(member) + " · 入会资料" : "成员资料"}
            </h2>
            <button
              type="button"
              className="jx-admin-subtle"
              disabled={saving}
              onClick={closeDetail}
            >
              关闭资料
            </button>
          </div>
          {detailLoading && <p role="status">正在加载私有资料…</p>}
          {detailError && (
            <p className="jx-admin-error" role="alert">
              {detailError}{" "}
              <button type="button" onClick={() => setSignal((n) => n + 1)}>
                载入最新资料
              </button>
            </p>
          )}
          {reviewMessage && <p role="status">{reviewMessage}</p>}
          {member?.profile && (
            <>
              <Badge status={member.status} />
              <dl className="jx-member-details">
                <div>
                  <dt>称呼 / 昵称</dt>
                  <dd>{member.profile.nickname || "未填写"}</dd>
                </div>
                <div>
                  <dt>家乡</dt>
                  <dd>{member.profile.hometown || "未填写"}</dd>
                </div>
                <div>
                  <dt>
                    {member.profile.contactType === "phone"
                      ? "手机号码"
                      : "微信号"}
                  </dt>
                  <dd>{member.profile.contactValue || "未填写"}</dd>
                </div>
                <div>
                  <dt>当前身份</dt>
                  <dd>
                    {(member.profile.roles || [])
                      .map((r) => roleNames[r] || r)
                      .join("、") || "未填写"}
                  </dd>
                </div>
                {member.profile.school && (
                  <div>
                    <dt>院校名称</dt>
                    <dd>{member.profile.school}</dd>
                  </div>
                )}
                {member.profile.otherRole && (
                  <div>
                    <dt>其他身份</dt>
                    <dd>{member.profile.otherRole}</dd>
                  </div>
                )}
                <div>
                  <dt>入会资料</dt>
                  <dd>{member.profile.completed ? "已完成" : "未完成"}</dd>
                </div>
                <div>
                  <dt>最近审核</dt>
                  <dd>{dateText(member.reviewedAt)}</dd>
                </div>
              </dl>
              <h3>自我介绍</h3>
              <p className="jx-member-intro">
                {member.profile.introduction || "尚未填写"}
              </p>
              {member.profile.completed ? (
                <div className="jx-admin-review">
                  <h3>审核入会资料</h3>
                  <p>
                    修改的只是社区内部审核状态，不会自动发邮件、通知或拉群。
                  </p>
                  <label htmlFor="jx-review-status">新审核状态</label>
                  <div>
                    <select
                      id="jx-review-status"
                      value={selectedStatus}
                      disabled={saving}
                      onChange={(e) => {
                        setSelectedStatus(e.target.value);
                        setConfirm(false);
                      }}
                    >
                      {["pending", "approved", "rejected"].map((key) => (
                        <option key={key} value={key}>
                          {statusNames[key]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={
                        saving ||
                        confirm ||
                        selectedStatus === member.status ||
                        !Number.isSafeInteger(member.reviewRevision)
                      }
                      onClick={() => setConfirm(true)}
                    >
                      更新审核状态
                    </button>
                  </div>
                  {confirm && (
                    <div
                      role="group"
                      aria-label="确认审核变更"
                      className="jx-review-confirm"
                    >
                      <p>
                        确认将 {personName(member)} 的审核状态改为「
                        {statusLabel(selectedStatus)}」？
                      </p>
                      <button
                        className="jx-admin-button"
                        type="button"
                        disabled={saving}
                        onClick={review}
                      >
                        {saving ? "提交中…" : "确认更新审核状态"}
                      </button>
                      <button
                        type="button"
                        className="jx-admin-subtle"
                        disabled={saving}
                        onClick={() => setConfirm(false)}
                      >
                        取消
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="jx-admin-empty">
                  成员仍在填写入会资料，完成后才可以进行审核。
                </p>
              )}
            </>
          )}
        </div>
      )}
      <AdminRoles ownerId={ownerId} />
    </section>
  );
}
