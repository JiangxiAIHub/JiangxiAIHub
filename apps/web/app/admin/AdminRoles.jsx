import React, { useEffect, useRef, useState } from "react";
import { api } from "../onboarding/model.mjs";

const messages = {
  user_not_found: "没有找到这个邮箱的账号。请对方先用该邮箱登录一次社区。",
  invalid_email: "请输入有效的邮箱地址。",
  last_admin: "至少需要保留一位管理员，不能移除最后一位。",
  verified_email_required: "该账号没有已验证邮箱，不能设为管理员。",
};
const explain = (e) =>
  messages[e?.data?.error] ||
  (e?.status === 403 || e?.status === 401
    ? "管理权限已失效，请重新登录。"
    : "暂时无法保存，稍后重试。");

// Admin identity is a database role; admins appoint or remove each other here.
export default function AdminRoles({ ownerId }) {
  const [admins, setAdmins] = useState(null),
    [email, setEmail] = useState(""),
    [pending, setPending] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    api("/api/admin/admins", { headers: { "X-Profile-Owner": ownerId } })
      .then((d) => live.current && setAdmins(d.admins || []))
      .catch((e) => live.current && setError(explain(e)));
    return () => {
      live.current = false;
    };
  }, [ownerId]);
  async function commit() {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data =
        pending.kind === "grant"
          ? await api("/api/admin/admins", {
              method: "POST",
              headers: { "X-Profile-Owner": ownerId },
              body: { email: pending.email, confirm: true },
            })
          : await api("/api/admin/admins/" + encodeURIComponent(pending.id), {
              method: "PATCH",
              headers: { "X-Profile-Owner": ownerId },
              body: { role: "member", confirm: true },
            });
      if (!live.current) return;
      setAdmins(data.admins || []);
      setNotice(
        pending.kind === "grant"
          ? data.changed
            ? "已将 " + pending.email + " 设为管理员。"
            : pending.email + " 已经是管理员。"
          : "已移除 " + pending.email + " 的管理员权限。"
      );
      if (pending.kind === "grant") setEmail("");
      setPending(null);
      if (data.self) window.location.assign("/");
    } catch (e) {
      if (live.current) setError(explain(e));
    } finally {
      if (live.current) setBusy(false);
    }
  }
  return (
    <section
      className="jx-admin-card jx-admin-roles"
      aria-labelledby="jx-admin-roles-title"
    >
      <div className="jx-admin-roles-head">
        <div>
          <h2 id="jx-admin-roles-title">管理员权限</h2>
          <p>
            管理员身份保存在数据库中。只能授予已用邮箱登录过的账号，至少保留一位管理员。
          </p>
        </div>
        <span className="jx-admin-count">
          {admins ? admins.length + " 位管理员" : "读取中…"}
        </span>
      </div>
      {admins && (
        <ul className="jx-admin-roster">
          {admins.map((a) => (
            <li key={a.id}>
              <span className="jx-admin-avatar" aria-hidden="true">
                {Array.from(a.displayName || a.email)[0].toUpperCase()}
              </span>
              <span className="jx-admin-roster-text">
                <strong>{a.displayName || a.email.split("@")[0]}</strong>
                <small>{a.email}</small>
              </span>
              {a.id === ownerId && <em className="jx-admin-you">你</em>}
              <button
                type="button"
                className="jx-admin-subtle"
                disabled={busy || admins.length < 2}
                title={admins.length < 2 ? "至少保留一位管理员" : undefined}
                onClick={() =>
                  setPending({ kind: "revoke", id: a.id, email: a.email })
                }
              >
                移除权限
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="jx-admin-grant"
        onSubmit={(e) => {
          e.preventDefault();
          const value = email.trim();
          if (value) setPending({ kind: "grant", email: value });
        }}
      >
        <label htmlFor="jx-admin-grant-email">添加管理员（账号邮箱）</label>
        <div>
          <input
            id="jx-admin-grant-email"
            type="email"
            maxLength={254}
            autoComplete="off"
            placeholder="name@example.com"
            value={email}
            disabled={busy}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button type="submit" disabled={busy || !email.trim()}>
            设为管理员
          </button>
        </div>
      </form>
      {pending && (
        <div
          className="jx-review-confirm"
          role="alertdialog"
          aria-live="polite"
        >
          <p>
            {pending.kind === "grant"
              ? "确认将 " +
                pending.email +
                " 设为管理员？对方将可以管理内容与成员资料。"
              : pending.id === ownerId
                ? "确认移除你自己的管理员权限？确认后你将离开管理后台。"
                : "确认移除 " + pending.email + " 的管理员权限？"}
          </p>
          <button
            type="button"
            className="jx-admin-button"
            disabled={busy}
            onClick={commit}
          >
            {busy ? "提交中…" : "确认"}
          </button>
          <button
            type="button"
            className="jx-admin-subtle"
            disabled={busy}
            onClick={() => setPending(null)}
          >
            取消
          </button>
        </div>
      )}
      {error && (
        <p className="jx-admin-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="jx-admin-notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
