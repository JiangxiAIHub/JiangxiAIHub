import React, { useEffect, useRef, useState } from "react";
import {
  api,
  changedFields,
  CITIES,
  ROLES,
  LIMITS,
  fromProfile,
  validateStep,
  cpLength,
} from "../onboarding/model.mjs";
import MemberAvatar, { avatarChoices } from "../components/MemberAvatar";
import Icon from "../components/Icon";
import ProfileCard, { visibleLabels, previewProjection } from "./ProfileCard";
import { Message, Flag, membershipText } from "./ui";
import "../member/profile.css";
const cloneProfile = (p) => fromProfile(p);
const normal = (p) =>
  Object.fromEntries(
    Object.entries(p).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])
  );
function explain(e) {
  if (e.status === 401)
    return "登录已失效，请重新登录。此页没有保存你的新内容。";
  if (e.status === 409)
    return "资料或账号在别处发生变更。请刷新页面，再核对保存。";
  if (e.status === 403)
    return "当前状态不能进行这项操作。请检查入会审核或登录状态。";
  if (e.status === 422) return "有些信息不符合要求，请检查输入或显示设置。";
  return "暂时无法确认保存成功。请稍后重试或刷新查看服务器状态。";
}
function PrivacyDialog({ data, open, close, save, busy, error }) {
  const ref = useRef(null);
  const { profile, preferences, membership } = data;
  const [vis, setVis] = useState(() => ({ ...preferences.visibility })),
    [publish, setPublish] = useState(preferences.published),
    [agree, setAgree] = useState(false);
  const eligible = membership === "approved";
  const checkedContact = publish && (vis.wechat || vis.phone);
  useEffect(() => {
    if (open && !ref.current.open) ref.current.showModal();
  }, [open]);
  const available = (key) => {
    if (key === "avatar") return true;
    if (key === "wechat" || key === "phone")
      return profile.contactType === key && !!profile.contactValue;
    return Array.isArray(profile[key])
      ? profile[key].length > 0
      : !!profile[key];
  };
  const hasField = Object.keys(visibleLabels).some(
    (k) => available(k) && vis[k]
  );
  return (
    <dialog
      ref={ref}
      className="mp-dialog"
      aria-labelledby="mp-privacy-title"
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const focusable = [
          ...ref.current.querySelectorAll(
            "button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]"
          ),
        ].filter((el) => el.getClientRects().length);
        const first = focusable[0],
          last = focusable.at(-1);
        if (!first) {
          e.preventDefault();
          return;
        }
        if (
          (e.shiftKey && document.activeElement === first) ||
          (!e.shiftKey && document.activeElement === last) ||
          !ref.current.contains(document.activeElement)
        ) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (
            busy ||
            (publish && (!eligible || !hasField || (checkedContact && !agree)))
          )
            return;
          save({
            published: publish,
            visibility: Object.fromEntries(
              Object.keys(visibleLabels).map((k) => [
                k,
                !!vis[k] &&
                  available(k) &&
                  (!["wechat", "phone"].includes(k) || publish),
              ])
            ),
            ...(publish && checkedContact ? { confirmContact: true } : {}),
          });
        }}
      >
        <header>
          <div>
            <p className="ms-kicker">你的公开名片</p>
            <h2 id="mp-privacy-title">隐私设置</h2>
          </div>
          <button
            autoFocus
            className="mp-close"
            type="button"
            aria-label="关闭隐私设置"
            disabled={busy}
            onClick={close}
          >
            ×
          </button>
        </header>
        <div className="mp-dialog-body">
          <label className="mp-publish">
            <span>
              <strong>公开个人主页</strong>
              <small>
                关闭时，任何人都无法通过公开链接查看。发布后，勾选的字段对互联网访客可见。
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={publish}
              disabled={!eligible || busy}
              onChange={(e) => {
                setPublish(e.target.checked);
                if (!e.target.checked)
                  setVis((v) => ({ ...v, wechat: false, phone: false }));
                setAgree(false);
              }}
            />
          </label>
          {!eligible && (
            <Message>
              通过入会审核后才能公开个人主页，当前仍可设置希望展示的字段。
            </Message>
          )}
          <p className="mp-field-label">选择展示内容</p>
          <div className="mp-visible-grid">
            {Object.entries(visibleLabels).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={
                    !!vis[key] &&
                    available(key) &&
                    (!["wechat", "phone"].includes(key) || publish)
                  }
                  disabled={
                    !available(key) ||
                    busy ||
                    (["wechat", "phone"].includes(key) && !publish)
                  }
                  onChange={(e) => {
                    setVis((v) => ({ ...v, [key]: e.target.checked }));
                    setAgree(false);
                  }}
                />
                <span>
                  {label}
                  {(key === "phone" || key === "wechat") && (
                    <small>敏感 · 默认不公开</small>
                  )}
                  {!available(key) && <small>尚未填写</small>}
                </span>
              </label>
            ))}
          </div>
          {checkedContact && (
            <div className="mp-contact-warning">
              <strong>你正在选择公开私人联系方式</strong>
              <p>
                微信号或手机号可能被搜索、复制、抓取。关闭或撤回主页无法删除第三方已保存的副本。
              </p>
              {publish && (
                <label>
                  <input
                    type="checkbox"
                    checked={agree}
                    disabled={busy}
                    onChange={(e) => setAgree(e.target.checked)}
                  />
                  我确认愿意将上述联系方式向互联网访客公开。
                </label>
              )}
            </div>
          )}
          {publish && !hasField && (
            <Message error>至少选择一项已填写的内容才能公开。</Message>
          )}
          {error && <Message error>{error}</Message>}
        </div>
        <footer>
          <button
            className="mp-outline"
            type="button"
            disabled={busy}
            onClick={close}
          >
            取消
          </button>
          <button
            className="ms-primary"
            type="submit"
            disabled={
              busy || (publish && (!hasField || (checkedContact && !agree)))
            }
          >
            {busy ? "保存中…" : "保存隐私设置"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
export default function ProfileSettings({ initial, ownerId, onSaved }) {
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState(() => cloneProfile(initial.profile));
  const [avatar, setAvatar] = useState(initial.preferences.avatarPreset);
  const [modal, setModal] = useState(false),
    [busy, setBusy] = useState(false),
    [errors, setErrors] = useState({}),
    [notice, setNotice] = useState(""),
    [error, setError] = useState(""),
    [modalError, setModalError] = useState("");
  const guard = useRef(false),
    privacyButton = useRef(null),
    form = useRef(null),
    live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const { profile, preferences, membership } = data;
  const delta = changedFields(cloneProfile(profile), normal(draft));
  const dirty = Object.keys(delta).length > 0;
  const isPublished =
    preferences.published &&
    membership === "approved" &&
    !!preferences.publicId;
  const path = isPublished
    ? "/profile/" + encodeURIComponent(preferences.publicId)
    : null;
  const preview = previewProjection(profile, preferences);
  const clearFeedback = () => {
    setNotice("");
    setError("");
  };
  function patch(values) {
    setDraft((v) => ({ ...v, ...values }));
    setErrors((old) =>
      Object.fromEntries(
        Object.entries(old).filter(([k]) => !Object.hasOwn(values, k))
      )
    );
    clearFeedback();
  }
  function field(key, extra = {}) {
    return {
      id: "mp-" + key,
      name: key,
      value: draft[key],
      onChange: (e) => patch({ [key]: e.target.value }),
      "aria-invalid": !!errors[key],
      "aria-describedby": errors[key] ? "mp-error-" + key : undefined,
      ...extra,
    };
  }
  function issue(key) {
    return errors[key] ? (
      <small className="mp-field-error" id={"mp-error-" + key} role="alert">
        {errors[key]}
      </small>
    ) : null;
  }
  async function persist(
    endpoint,
    body,
    revision,
    { isPrivacy = false, isProfile = false } = {}
  ) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    clearFeedback();
    setModalError("");
    try {
      const next = await api(endpoint, {
        method: "PATCH",
        headers: {
          "If-Match": '"' + revision + '"',
          "X-Profile-Owner": ownerId,
        },
        body,
      });
      if (next.user?.id !== ownerId || !next.profile || !next.preferences)
        throw new Error("bad result");
      if (!live.current) return;
      setData(next);
      if (isProfile) setDraft(cloneProfile(next.profile));
      setAvatar(next.preferences.avatarPreset);
      setNotice(
        isProfile
          ? "个人资料已保存。已修改的公开字段需重新授权展示。"
          : isPrivacy
          ? "隐私设置已保存。"
          : "头像已更新。"
      );
      if (isPrivacy) {
        setModal(false);
        requestAnimationFrame(() => privacyButton.current?.focus());
      }
      onSaved();
    } catch (e) {
      if (!live.current) return;
      if (isProfile && e.status === 422 && e.data?.fields) {
        setErrors(e.data.fields);
        requestAnimationFrame(() =>
          form.current?.querySelector('[aria-invalid="true"]')?.focus()
        );
      }
      if (isPrivacy) setModalError(explain(e));
      else setError(explain(e));
    } finally {
      guard.current = false;
      if (live.current) setBusy(false);
    }
  }
  function saveProfile(e) {
    e.preventDefault();
    const errors = Object.assign(
      {},
      ...[0, 1, 2].map((i) => validateStep(draft, i))
    );
    setErrors(errors);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() =>
        form.current?.querySelector('[aria-invalid="true"]')?.focus()
      );
      return;
    }
    if (dirty)
      persist("/api/member/profile", { profile: delta }, profile.revision, {
        isProfile: true,
      });
  }
  function closePrivacy() {
    setModal(false);
    setModalError("");
    requestAnimationFrame(() => privacyButton.current?.focus());
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        new URL(path, window.location.origin).href
      );
      setNotice("个人主页链接已复制。");
    } catch {
      setError("无法复制链接，请使用「查看公开主页」后从地址栏复制。");
    }
  }
  if (!profile.completed)
    return (
      <Message>
        请先完成入会资料，再来修改个人资料。<a href="/">返回首页，继续完善</a>
      </Message>
    );
  return (
    <div className="mp-settings">
      <div className="mp-identity-box">
        <MemberAvatar preset={avatar} size={76} />
        <div>
          <strong>{profile.nickname}</strong>
          <p>{membershipText[membership]}</p>
        </div>
        <div className="mp-identity-actions">
          <Flag status={isPublished ? "published" : "pending"}>
            {isPublished ? "主页已公开" : "主页未公开"}
          </Flag>
          <button
            type="button"
            className="mp-outline"
            ref={privacyButton}
            disabled={busy || dirty || avatar !== preferences.avatarPreset}
            onClick={() => {
              setModalError("");
              setModal(true);
            }}
          >
            隐私设置
          </button>
        </div>
      </div>
      {(dirty || avatar !== preferences.avatarPreset) && (
        <div className="mp-inline-notice">
          <span>有未保存的修改</span>
          <button
            type="button"
            className="ms-text-button"
            disabled={busy}
            onClick={() => {
              setDraft(cloneProfile(profile));
              setAvatar(preferences.avatarPreset);
              setErrors({});
              clearFeedback();
            }}
          >
            恢复已保存内容
          </button>
        </div>
      )}
      {notice && <Message>{notice}</Message>}
      {error && <Message error>{error}</Message>}
      <section className="mp-section">
        <div className="mp-section-title">
          <div>
            <h2>头像</h2>
            <p>选择一个喜欢的小伙伴。所有头像均为站内原创，无需上传照片。</p>
          </div>
          <button
            className="mp-outline"
            disabled={busy}
            type="button"
            onClick={() => {
              const choices = avatarChoices.filter((x) => x.preset !== avatar);
              setAvatar(
                choices[Math.floor(Math.random() * choices.length)].preset
              );
            }}
          >
            随机换一个
          </button>
        </div>
        <fieldset
          className="mp-avatar-options"
          aria-label="选择头像"
          disabled={busy}
        >
          {avatarChoices.map((item) => (
            <label key={item.preset} data-selected={avatar === item.preset}>
              <input
                name="avatar"
                type="radio"
                value={item.preset}
                checked={avatar === item.preset}
                onChange={() => {
                  setAvatar(item.preset);
                  clearFeedback();
                }}
              />
              <MemberAvatar preset={item.preset} size={50} />
              <span>{item.label}</span>
            </label>
          ))}
        </fieldset>
        <div className="mp-save-row">
          <small>
            如果头像已经公开，新头像也会展示在个人主页。可在隐私设置关闭头像展示。
          </small>
          <button
            className="ms-primary"
            type="button"
            disabled={busy || avatar === preferences.avatarPreset}
            onClick={() =>
              persist(
                "/api/member/profile/preferences",
                { avatarPreset: avatar },
                preferences.revision
              )
            }
          >
            {busy ? "处理中…" : "保存头像"}
          </button>
        </div>
      </section>
      <form
        ref={form}
        className="mp-section ms-form"
        onSubmit={saveProfile}
        noValidate
      >
        <div className="mp-section-title">
          <div>
            <h2>入会资料</h2>
            <p>
              编辑你之前填写的入会信息。联系方式始终仅自己与授权审核者可见，除非你明确公开。
            </p>
          </div>
        </div>
        <fieldset disabled={busy}>
          <div className="ms-field-row">
            <div>
              <label htmlFor="mp-nickname">称呼 / 昵称</label>
              <input
                {...field("nickname", {
                  maxLength: LIMITS.nickname,
                  required: true,
                })}
              />
              {issue("nickname")}
            </div>
            <div>
              <label htmlFor="mp-hometown">家乡</label>
              <select {...field("hometown", { required: true })}>
                <option value="">请选择</option>
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              {issue("hometown")}
            </div>
          </div>
          <label htmlFor="mp-contactType">联系方式类型</label>
          <select
            {...field("contactType")}
            onChange={(e) =>
              patch({ contactType: e.target.value, contactValue: "" })
            }
          >
            <option value="wechat">微信号</option>
            <option value="phone">手机号</option>
          </select>
          {issue("contactType")}
          <label htmlFor="mp-contactValue">
            {draft.contactType === "phone" ? "手机号" : "微信号"}
          </label>
          <input
            {...field("contactValue", {
              type: draft.contactType === "phone" ? "tel" : "text",
              maxLength: LIMITS.contactValue,
              autoComplete: "off",
              required: true,
            })}
          />
          {issue("contactValue")}
          <p className="mp-field-label">当前身份 · 最多两项</p>
          <div
            className="mp-role-options"
            role="group"
            aria-label="当前身份"
            aria-invalid={!!errors.roles}
            aria-describedby={errors.roles ? "mp-error-roles" : undefined}
          >
            {ROLES.map(([id, label]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={draft.roles.includes(id)}
                  disabled={
                    busy ||
                    (!draft.roles.includes(id) && draft.roles.length >= 2)
                  }
                  onChange={(e) => {
                    const roles = e.target.checked
                      ? [...draft.roles, id]
                      : draft.roles.filter((r) => r !== id);
                    patch({
                      roles,
                      ...(!roles.includes("academic") ? { school: "" } : {}),
                      ...(!roles.includes("other") ? { otherRole: "" } : {}),
                    });
                  }}
                />
                {label}
              </label>
            ))}
          </div>
          {issue("roles")}
          {draft.roles.includes("academic") && (
            <>
              <label htmlFor="mp-school">院校名称（选填）</label>
              <input {...field("school", { maxLength: LIMITS.school })} />
              {issue("school")}
            </>
          )}
          {draft.roles.includes("other") && (
            <>
              <label htmlFor="mp-otherRole">说明其他身份</label>
              <input
                {...field("otherRole", {
                  required: true,
                  maxLength: LIMITS.otherRole,
                })}
              />
              {issue("otherRole")}
            </>
          )}
          <label htmlFor="mp-introduction">自我介绍</label>
          <textarea
            {...field("introduction", {
              required: true,
              maxLength: LIMITS.introduction,
              rows: 5,
            })}
          />
          {issue("introduction")}
          <small>
            {cpLength(draft.introduction)} / {LIMITS.introduction} 字
          </small>
        </fieldset>
        {issue("_form")}
        <div className="mp-save-row">
          <small>{dirty ? "有未保存的修改" : "资料已同步"}</small>
          <button
            className="ms-primary"
            type="submit"
            disabled={busy || !dirty}
          >
            {busy ? "处理中…" : "保存个人资料"}
          </button>
        </div>
      </form>
      <section className="mp-section">
        <div className="mp-section-title">
          <div>
            <h2>公开个人主页</h2>
            <p>
              先预览，再决定展示给谁看。登录邮箱、内部身份编号、审核状态永远不公开。
            </p>
          </div>
        </div>
        {(dirty || avatar !== preferences.avatarPreset) && (
          <Message>
            请先保存或恢复正在编辑的资料与头像，再设置公开内容。
          </Message>
        )}
        <div className="mp-public-status">
          <Icon name={isPublished ? "globe" : "lock"} />
          <div>
            <strong>
              {isPublished ? "已公开" : "未公开 · 仅你可见的预览"}
            </strong>
            <p>
              {isPublished
                ? "任何知道链接的人都可以访问。"
                : "未发布时不会生成可访问个人主页的链接。"}
            </p>
          </div>
          {isPublished && (
            <div className="mp-public-actions">
              <a
                className="mp-outline"
                href={path}
                target="_blank"
                rel="noopener noreferrer"
              >
                查看公开主页 ↗
              </a>
              <button className="mp-outline" onClick={copy} type="button">
                复制链接
              </button>
            </div>
          )}
        </div>
        <ProfileCard profile={preview} />
      </section>
      {modal && (
        <PrivacyDialog
          open
          data={data}
          close={closePrivacy}
          busy={busy}
          error={modalError}
          save={(body) =>
            persist(
              "/api/member/profile/preferences",
              body,
              preferences.revision,
              { isPrivacy: true }
            )
          }
        />
      )}
    </div>
  );
}
