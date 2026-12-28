import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "@remix-run/react";
import {
  CITIES,
  ROLES,
  PROMPTS,
  STEPS,
  LIMITS,
  api,
  changedFields,
  cpLength,
  fromProfile,
  resumeStep,
  safeReturn,
  validateStep,
} from "./model.mjs";
import MemberAvatar from "../components/MemberAvatar";
import { BrandMark } from "../components/BrandIdentity";
import "./community.css";
import "./avatar.css";
import "./flow-motion.css";

const clean = (draft) =>
  Object.fromEntries(
    Object.entries(draft).map(([k, v]) => [
      k,
      typeof v === "string" ? v.trim() : v,
    ])
  );
function SessionLinks({ user, profile, onOnboard }) {
  const location = useLocation();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [menu, setMenu] = useState("closed");
  const account = useRef(null);
  const trigger = useRef(null);
  const open = menu !== "closed";

  useEffect(() => {
    setMenu("closed");
  }, [location.pathname, location.search, user?.id]);
  useEffect(() => {
    const outside = (event) => {
      if (!account.current?.contains(event.target)) setMenu("closed");
    };
    const escape = (event) => {
      if (event.key !== "Escape" || !open) return;
      event.stopPropagation();
      setMenu("closed");
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  if (!user)
    return location.pathname === "/login" ? null : (
      <a
        className="jx-account-link"
        aria-label="登录 / 注册"
        href={
          "/login?returnTo=" +
          encodeURIComponent(
            safeReturn(location.pathname + location.search + location.hash)
          )
        }
      >
        登录<span className="jx-register-suffix"> / 注册</span>
      </a>
    );

  async function logout() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await api("/api/auth/logout", { method: "POST", body: {} });
      window.location.assign("/");
    } catch {
      setError("退出失败，请重试。");
      setPending(false);
    }
  }
  const label = profile?.nickname?.trim() || "成员";

  return (
    <div
      className="jx-account"
      ref={account}
      onPointerEnter={(event) => {
        if (
          event.pointerType === "mouse" &&
          window.matchMedia("(hover: hover)").matches
        )
          setMenu((state) => (state === "closed" ? "hovered" : state));
      }}
      onPointerLeave={() => {
        if (!account.current?.contains(document.activeElement))
          setMenu((state) => (state === "hovered" ? "closed" : state));
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setMenu("closed");
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="jx-avatar-trigger"
        aria-label="账号菜单"
        aria-expanded={open}
        aria-controls="jx-account-popover"
        onClick={() =>
          setMenu((state) => (state === "pinned" ? "closed" : "pinned"))
        }
      >
        <span aria-hidden="true" className="jx-avatar">
          <MemberAvatar preset={user.avatarPreset} size={31} />
        </span>
        <span className="jx-avatar-caret" aria-hidden="true">
          ⌄
        </span>
      </button>
      <div
        id="jx-account-popover"
        className="jx-account-popover"
        hidden={!open}
      >
        <div className="jx-account-summary">
          <span className="jx-account-name">{label}</span>
          <small>
            {user.admin === true
              ? profile?.completed
                ? "管理员"
                : "管理员 · 入会资料待完善"
              : profile?.completed
              ? "社区成员"
              : "入会资料待完善"}
          </small>
        </div>
        <a href="/workspace">会员工作台</a>
        <a href="/workspace?tab=profile">个人资料</a>
        {user.admin === true && <a href="/admin">管理后台</a>}
        {onOnboard && (
          <button
            type="button"
            className="jx-account-action"
            onClick={() => {
              setMenu("closed");
              onOnboard();
            }}
          >
            完善入会资料
          </button>
        )}
        <a href="/">社区首页</a>
        <button type="button" disabled={pending} onClick={logout}>
          {pending ? "退出中…" : "退出登录"}
        </button>
        {error && (
          <small role="alert" className="jx-err">
            {error}
          </small>
        )}
      </div>
    </div>
  );
}

export function CommunityShell({ session }) {
  const user = session?.user;
  let profile = session?.profile;
  const isAdmin = user?.admin === true;
  // Members must finish onboarding before using the community. Administrators
  // operate the site: their own profile is optional and never blocks a page.
  const [adminOnboard, setAdminOnboard] = useState(false);
  // The dialog saves drafts as it goes; reopening it must start from the
  // latest saved revision, not the one rendered with the page.
  const [saved, setSaved] = useState(null);
  if (saved && saved.userId === user?.id) profile = saved.profile;
  const pending = !!(user && profile && !profile.completed);
  return (
    <>
      <SessionLinks
        user={user}
        profile={profile}
        onOnboard={
          pending && isAdmin && !adminOnboard
            ? () => setAdminOnboard(true)
            : undefined
        }
      />
      {pending && (!isAdmin || adminOnboard) && (
        <Onboard
          key={user.id}
          userId={user.id}
          profile={profile}
          isAdmin={isAdmin}
          onClose={
            isAdmin
              ? (latest) => {
                  if (latest) setSaved({ userId: user.id, profile: latest });
                  setAdminOnboard(false);
                }
              : undefined
          }
        />
      )}
    </>
  );
}
export default CommunityShell;

function FieldError({ name, errors }) {
  return errors[name] ? (
    <span id={"jx-err-" + name} className="jx-err" role="alert">
      {errors[name]}
    </span>
  ) : null;
}
function Onboard({ userId, profile, isAdmin = false, onClose }) {
  const [draft, setDraft] = useState(() => fromProfile(profile));
  const current = useRef(draft),
    server = useRef({
      ...clean(fromProfile(profile)),
      contactType: profile.contactType || "",
    }),
    revision = useRef(profile.revision ?? 0),
    lastSaved = useRef(null);
  const alive = useRef(false),
    queue = useRef(Promise.resolve()),
    timer = useRef(null),
    locked = useRef(false),
    blocked = useRef(false);
  const dialog = useRef(null),
    focusHeading = useRef(null),
    latestFlush = useRef(null),
    currentInput = useRef(null);
  const [step, setStep] = useState(() => resumeStep(draft)),
    [errors, setErrors] = useState({}),
    [busy, setBusy] = useState(false),
    [travel, setTravel] = useState(null);
  const [save, setSave] = useState(""),
    [message, setMessage] = useState(""),
    [conflict, setConflict] = useState(false),
    [leaving, setLeaving] = useState(false);
  useEffect(() => {
    alive.current = true;
    const el = dialog.current,
      focused = document.activeElement,
      overflow = document.body.style.overflow;
    el.showModal();
    document.body.style.overflow = "hidden";
    focusHeading.current?.focus();
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      el.close();
      document.body.style.overflow = overflow;
      if (focused instanceof HTMLElement && focused.isConnected)
        focused.focus();
    };
  }, []);
  useEffect(() => {
    focusHeading.current?.focus();
  }, [step, leaving]);
  function handleError(ex) {
    if (!alive.current) return;
    if (
      ex.status === 401 ||
      ex.data?.error === "account_changed" ||
      ex.data?.error === "already_completed"
    ) {
      blocked.current = true;
      window.location.reload();
      return;
    }
    if (ex.data?.error === "stale_profile") {
      blocked.current = true;
      setConflict(true);
      setMessage(
        "另一页已经更新了资料。请重新载入服务器草稿，以免覆盖新内容。"
      );
    } else if (ex.data?.fields) {
      setErrors(ex.data.fields);
      setMessage(ex.data.fields._form || "请检查标出的字段。");
    } else {
      setMessage("没有保存成功。内容还在本页，请检查网络后重试。");
    }
    setSave("未保存");
  }
  function flush(complete = false) {
    clearTimeout(timer.current);
    const operation = queue.current.then(async () => {
      if (!alive.current || blocked.current) throw new Error("stopped");
      const snapshot = clean(current.current),
        patch = changedFields(server.current, snapshot);
      if (!Object.keys(patch).length && !complete) {
        setSave("草稿已保存");
        return;
      }
      setSave("保存中…");
      let data;
      try {
        data = await api("/api/me/onboarding", {
          method: complete ? "POST" : "PATCH",
          body: patch,
          headers: {
            "If-Match": '"' + revision.current + '"',
            "X-Profile-Owner": userId,
          },
        });
      } catch (e) {
        handleError(e);
        throw e;
      }
      if (!alive.current) return;
      if (
        data.user?.id !== userId ||
        !data.profile ||
        typeof data.profile.revision !== "number" ||
        (complete && !data.profile.completed)
      ) {
        blocked.current = true;
        setConflict(true);
        setMessage("资料状态未确认，请重新载入后继续。");
        throw new Error("unconfirmed_profile");
      }
      server.current = clean(fromProfile(data.profile));
      revision.current = data.profile.revision;
      lastSaved.current = data.profile;
      if (
        !Object.keys(changedFields(server.current, clean(current.current)))
          .length
      )
        setSave("草稿已保存");
      setMessage("");
    });
    queue.current = operation.catch(() => {});
    return operation;
  }
  latestFlush.current = flush;
  function update(values) {
    if (locked.current || blocked.current) return;
    const next = { ...current.current, ...values };
    current.current = next;
    setDraft(next);
    setSave("修改待保存");
    setMessage("");
    setErrors((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => !(k in values)))
    );
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => latestFlush.current().catch(() => {}),
      650
    );
  }
  function field(name, additional = {}) {
    return {
      id: "jx-" + name,
      name,
      value: draft[name],
      "aria-invalid": !!errors[name],
      "aria-describedby":
        [additional.hint, errors[name] && "jx-err-" + name]
          .filter(Boolean)
          .join(" ") || undefined,
      onChange: (e) => update({ [name]: e.target.value }),
      ...additional.props,
    };
  }
  function markErrors(bad) {
    setErrors(bad);
    const k = Object.keys(bad)[0];
    requestAnimationFrame(() => document.getElementById("jx-" + k)?.focus());
  }
  function toggleRole(id) {
    const selected = draft.roles.includes(id),
      roles = selected
        ? draft.roles.filter((r) => r !== id)
        : [...draft.roles, id];
    if (roles.length > 2) return;
    update({
      roles,
      ...(!roles.includes("academic") ? { school: "" } : {}),
      ...(!roles.includes("other") ? { otherRole: "" } : {}),
    });
  }
  async function action(kind) {
    if (locked.current) return;
    if (kind === "advance") {
      const bad = validateStep(current.current, step);
      if (Object.keys(bad).length) {
        markErrors(bad);
        return;
      }
    }
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (kind !== "logout-now") await flush(kind === "advance" && step === 2);
      if (kind === "close" && onClose) {
        if (alive.current) onClose(lastSaved.current);
        return;
      }
      if (kind === "admin" && isAdmin) {
        window.location.assign("/admin");
        return;
      }
      if (kind === "logout" || kind === "logout-now") {
        try {
          await api("/api/auth/logout", { method: "POST", body: {} });
        } catch {
          if (alive.current)
            setMessage("没有成功退出。你仍留在本页，可以重试。");
          return;
        }
        window.location.assign("/");
        return;
      }
      if (!alive.current) return;
      if (kind === "advance" && step === 2) {
        window.location.reload();
        return;
      }
      if (kind === "advance" || kind === "back") {
        setErrors({});
        setTravel(kind === "back" ? "back" : "forward");
        setStep((s) => s + (kind === "back" ? -1 : 1));
      }
    } catch (e) {
      if (
        (kind === "logout" || kind === "logout-now") &&
        !e.data &&
        !blocked.current &&
        alive.current
      )
        setMessage("没有成功退出。你仍留在本页，可以重试。");
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function keepFocus(event) {
    if (event.key !== "Tab") return;
    const el = dialog.current;
    const visible = [
      ...el.querySelectorAll("button,input,select,textarea,a[href]"),
    ].filter((n) => !n.matches(":disabled") && n.getClientRects().length);
    if (!visible.length) {
      event.preventDefault();
      el.focus();
      return;
    }
    const first = visible[0],
      last = visible.at(-1),
      active = document.activeElement;
    if (event.shiftKey && (active === first || !visible.includes(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
  const roleHint = "已选 " + draft.roles.length + " / 2";
  const restored = (profile.revision ?? 0) > 0;
  const saveTone = conflict || save === "未保存" ? "error"
    : save === "保存中…" ? "saving"
    : save === "修改待保存" ? "pending"
    : save === "草稿已保存" || restored ? "saved" : "idle";
  return (
    <dialog
      ref={dialog}
      className="jx-dialog jx-member-flow"
      aria-label="完善入会资料"
      onKeyDown={keepFocus}
      onCancel={(e) => {
        e.preventDefault();
        if (busy) return;
        if (onClose) action("close");
        else setLeaving(true);
      }}
    >
      <div className="jx-panel">
        <section className="jx-form-side">
          <div className="jx-topline">
            <span className="jx-join-brand">
              <BrandMark />
              江西 AI 圈 <span>／ 入会资料</span>
            </span>
            {onClose ? (
              <button
                type="button"
                onClick={() => action("close")}
                disabled={busy || conflict}
              >
                稍后填写
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setLeaving((v) => !v)}
                disabled={busy}
              >
                {leaving ? "继续填写" : "稍后填写"}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                disabled={busy || conflict}
                onClick={() => action("admin")}
              >
                进入管理后台
              </button>
            )}
            {isAdmin && conflict && (
              <a href="/admin">不保存本页修改，进入管理后台</a>
            )}
          </div>
          {!leaving && (
            <ol className="jx-stepper" aria-label="入会步骤">
              {STEPS.map((name, i) => (
                <li
                  key={name}
                  aria-current={i === step ? "step" : undefined}
                  data-done={i < step}
                >
                  <span aria-hidden="true">{i < step ? "✓" : i + 1}</span>
                  {name}
                </li>
              ))}
            </ol>
          )}
          {leaving ? (
            <div className="jx-leave">
              <h2 tabIndex="-1" ref={focusHeading}>
                下次接着填？
              </h2>
              <p>
                选择「保存并退出」后会退出当前账号。下次登录会再次打开这里，接着完善资料。
              </p>
              <div className="jx-buttons">
                <button
                  className="jx-primary"
                  onClick={() => action("logout")}
                  disabled={busy || conflict}
                >
                  保存并退出
                </button>
                <button
                  className="jx-secondary"
                  onClick={() => setLeaving(false)}
                  disabled={busy}
                >
                  返回填写
                </button>
              </div>
              {(conflict || message) && (
                <button
                  className="jx-link"
                  type="button"
                  onClick={() => action("logout-now")}
                  disabled={busy}
                >
                  不保存本页修改，直接退出登录
                </button>
              )}
            </div>
          ) : (
            <form
              autoComplete="off"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                action("advance");
              }}
            >
              <h2 ref={focusHeading} tabIndex="-1">
                {["怎么称呼你？", "你目前的身份是？", "介绍一下自己"][step]}
              </h2>
              <p className="jx-intro">
                {
                  [
                    "留下称呼和家乡，方便活动签到、认识同城伙伴。",
                    "选一至两项，方便伙伴了解你的专长。",
                    "从最近在做的事说起，或说说你希望在圈里遇见谁。",
                  ][step]
                }
              </p>
              <fieldset key={step} disabled={busy || conflict} className="jx-fields" data-travel={travel || undefined}>
                {step === 0 && (
                  <>
                    <label htmlFor="jx-nickname">称呼 / 昵称</label>
                    <input
                      {...field("nickname")}
                      autoComplete="nickname"
                      placeholder="群内昵称或常用称呼"
                    />
                    <FieldError name="nickname" errors={errors} />
                    <fieldset className="jx-contact">
                      <legend>联系方式</legend>
                      <div className="jx-segment">
                        {[
                          ["wechat", "微信号"],
                          ["phone", "手机号"],
                        ].map(([v, label]) => (
                          <label key={v}>
                            <input
                              type="radio"
                              name="contactType"
                              value={v}
                              checked={draft.contactType === v}
                              onChange={() =>
                                update({ contactType: v, contactValue: "" })
                              }
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <label className="sr-only" htmlFor="jx-contactValue">
                      {draft.contactType === "phone" ? "手机号码" : "微信号"}
                    </label>
                    <input
                      {...field("contactValue", { hint: "jx-contact-note" })}
                      inputMode={draft.contactType === "phone" ? "tel" : "text"}
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={
                        draft.contactType === "phone"
                          ? "含区号，例如 +86…"
                          : "填写微信号，不是微信昵称"
                      }
                    />
                    <small id="jx-contact-note">
                      供组织者联系你。默认不公开，可在个人资料中调整。
                    </small>
                    <FieldError name="contactValue" errors={errors} />
                    <label htmlFor="jx-hometown">家乡</label>
                    <select {...field("hometown")}>
                      <option value="">请选择你的家乡</option>
                      {CITIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                    <FieldError name="hometown" errors={errors} />
                  </>
                )}
                {step === 1 && (
                  <>
                    <fieldset
                      className="jx-roles"
                      id="jx-roles"
                      tabIndex="-1"
                      aria-invalid={!!errors.roles}
                      aria-describedby={errors.roles ? "jx-role-hint jx-err-roles" : "jx-role-hint"}
                    >
                      <legend>
                        当前身份{" "}
                        <span id="jx-role-hint" aria-live="polite">
                          {roleHint}
                        </span>
                      </legend>
                      <div>
                        {ROLES.map(([id, label, desc]) => (
                          <label
                            key={id}
                            data-checked={draft.roles.includes(id)}
                          >
                            <input
                              type="checkbox"
                              name="roles"
                              aria-label={label}
                              checked={draft.roles.includes(id)}
                              disabled={
                                !draft.roles.includes(id) &&
                                draft.roles.length >= 2
                              }
                              onChange={() => toggleRole(id)}
                            />
                            <span>
                              {label}
                              <small>{desc}</small>
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <FieldError name="roles" errors={errors} />
                    {draft.roles.includes("academic") && (
                      <>
                        <label htmlFor="jx-school">
                          院校名称 <small>选填</small>
                        </label>
                        <input
                          {...field("school")}
                          placeholder="例如：南昌大学"
                        />
                        <FieldError name="school" errors={errors} />
                      </>
                    )}
                    {draft.roles.includes("other") && (
                      <>
                        <label htmlFor="jx-otherRole">其他身份</label>
                        <input
                          {...field("otherRole")}
                          placeholder="用你自己的话写"
                        />
                        <FieldError name="otherRole" errors={errors} />
                      </>
                    )}
                  </>
                )}
                {step === 2 && (
                  <>
                    <label htmlFor="jx-introduction">自我介绍</label>
                    <small id="jx-idea">以下是写作灵感，不是必选项：</small>
                    <ul className="jx-prompts">
                      {PROMPTS.slice(1).map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                    <textarea
                      ref={currentInput}
                      {...field("introduction", { hint: "jx-idea" })}
                      rows={4}
                      placeholder="最近在做……我想加入江西 AI 圈，是因为……"
                    />
                    <small className="jx-count">
                      {cpLength(draft.introduction)} / {LIMITS.introduction}
                    </small>
                    <FieldError name="introduction" errors={errors} />
                  </>
                )}
              </fieldset>
              <div className="jx-foot">
                <span className="jx-status jx-save-receipt" data-state={saveTone} role="status" aria-atomic="true">
                  <span className="jx-receipt-sign" aria-hidden="true"/>
                  {save || (restored ? "已接上次草稿" : "下次登录可继续填写")}
                </span>
                <div className="jx-buttons">
                  {step > 0 && (
                    <button
                      className="jx-secondary"
                      type="button"
                      disabled={busy || conflict}
                      onClick={() => action("back")}
                    >
                      上一步
                    </button>
                  )}
                  <button
                    className="jx-primary"
                    disabled={busy || conflict}
                    type="submit"
                  >
                    {busy ? "保存中…" : step === 2 ? "完成入会资料" : "下一步"}
                  </button>
                </div>
              </div>
            </form>
          )}
          {message && (
            <div className="jx-notice" role="alert">
              {message}
              {conflict ? (
                <button type="button" onClick={() => window.location.reload()}>
                  重新载入草稿
                </button>
              ) : (
                !leaving && (
                  <button
                    type="button"
                    onClick={() => action("retry")}
                    disabled={busy}
                  >
                    重试保存草稿
                  </button>
                )
              )}
            </div>
          )}
        </section>
      </div>
    </dialog>
  );
}
