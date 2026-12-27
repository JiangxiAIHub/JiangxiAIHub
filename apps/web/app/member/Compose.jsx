import React, { useRef, useState } from "react";
import { Link } from "@remix-run/react";
import { api } from "../onboarding/model.mjs";
import { errorText, kindText, Message, navTo } from "./ui";
const empty = { title: "", city: "", eventDate: "", summary: "" };
export default function Compose({ ownerId, kind }) {
  const [fields, setFields] = useState(empty),
    [posting, setPosting] = useState(false),
    [err, setErr] = useState(null),
    [done, setDone] = useState(false);
  const attempt = useRef(null),
    guard = useRef(false),
    alert = useRef(null);
  const event = kind === "event";
  function field(k) {
    return {
      id: "ms-input-" + k,
      name: k,
      value: fields[k],
      onChange: (e) => {
        setFields((v) => ({ ...v, [k]: e.target.value }));
        setErr(null);
      },
    };
  }
  async function submit(e) {
    e.preventDefault();
    if (guard.current) return;
    const body = {
      kind,
      title: fields.title.trim(),
      city: fields.city.trim(),
      summary: fields.summary.trim(),
      ...(event ? { eventDate: fields.eventDate } : {}),
    };
    if (
      Array.from(body.title).length < 2 ||
      Array.from(body.city).length < 2 ||
      Array.from(body.summary).length < 10
    ) {
      setErr({
        message: "请填写至少 2 个字的标题和城市，以及至少 10 个字的介绍。",
      });
      return;
    }
    // Reuse the key on ambiguous transport failures, even after a double tap.
    const fingerprint = JSON.stringify(body);
    if (attempt.current?.fingerprint !== fingerprint)
      attempt.current = { fingerprint, key: crypto.randomUUID() };
    setPosting(true);
    guard.current = true;
    setErr(null);
    try {
      const result = await api("/api/member/submissions", {
        method: "POST",
        headers: { "X-Profile-Owner": ownerId },
        body: { ...body, requestId: attempt.current.key },
      });
      if (!result.item?.id) throw new Error("invalid response");
      setDone(true);
    } catch (e) {
      setErr({ message: errorText(e), status: e.status });
    } finally {
      setPosting(false);
      guard.current = false;
      requestAnimationFrame(() => alert.current?.focus());
    }
  }
  if (done)
    return (
      <section className="ms-box ms-success">
        <h2 ref={alert} tabIndex={-1}>
          投稿已提交，等待审核
        </h2>
        <p>
          管理员审核通过后才会发布到{event ? "活动与共学" : "项目与共创"}
          。你可以在「我的投稿」查看进度。
        </p>
        <Link className="ms-primary" to={navTo("mine")}>
          查看我的投稿 →
        </Link>
      </section>
    );
  return (
    <form className="ms-form ms-box" onSubmit={submit}>
      <p className="ms-form-note">
        以下内容通过审核后将公开。请勿填写私人微信、电话或其他人的联系方式。
      </p>
      <fieldset disabled={posting}>
        <label htmlFor="ms-input-title">
          {event ? "活动名称" : "提案标题"}
        </label>
        <input
          {...field("title")}
          required
          minLength={2}
          maxLength={80}
          placeholder={
            event ? "例如：南昌周末 AI 读书会" : "用一句话说明想共同完成的事"
          }
        />
        <div className="ms-field-row">
          <div>
            <label htmlFor="ms-input-city">城市</label>
            <input
              {...field("city")}
              required
              minLength={2}
              maxLength={32}
              placeholder={
                event ? "例如：南昌 / 线上" : "例如：宜春 / 不限城市"
              }
            />
          </div>
          {event && (
            <div>
              <label htmlFor="ms-input-eventDate">活动日期</label>
              <input {...field("eventDate")} type="date" required />
            </div>
          )}
        </div>
        <label htmlFor="ms-input-summary">
          {event ? "活动介绍" : "提案介绍"}
        </label>
        <textarea
          {...field("summary")}
          required
          minLength={10}
          maxLength={1000}
          rows={5}
          aria-describedby="ms-help-summary"
          placeholder={
            event
              ? "介绍主题、适合谁参加和活动安排。"
              : "说说项目目标、需要的伙伴，以及期望怎样合作。"
          }
        />
        <small id="ms-help-summary">10–1000 个字</small>
      </fieldset>
      {err && (
        <div ref={alert} tabIndex={-1}>
          <Message error>
            {err.message}{" "}
            {err.status === 401 && (
              <a
                href={
                  "/login?returnTo=" +
                  encodeURIComponent(location.pathname + location.search)
                }
              >
                重新登录
              </a>
            )}
          </Message>
        </div>
      )}
      <div className="ms-form-end">
        <small>投稿类型：{kindText[kind]}</small>
        <button className="ms-primary" type="submit" disabled={posting}>
          {posting ? "正在提交…" : "提交审核"}
        </button>
      </div>
    </form>
  );
}
