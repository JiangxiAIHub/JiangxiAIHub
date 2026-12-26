import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "@remix-run/react";
import { api, safeReturn } from "./model.mjs";
import "./community.css";
import "./flow-motion.css";

const loginError = (err) =>
  err?.status === 429
    ? "请求过于频繁，请稍后再试。"
    : err?.status === 503
    ? "此登录方式暂时不可用，请稍后再试或换一种方式。"
    : typeof err?.data?.error === "string" &&
      /[\u3400-\u9fff]/u.test(err.data.error)
    ? err.data.error
    : "请求未成功。请检查网络后重试。";

export default function Login() {
  const [params] = useSearchParams(),
    returnTo = safeReturn(params.get("returnTo"));
  const [email, setEmail] = useState(""),
    [code, setCode] = useState(""),
    [stage, setStage] = useState("request"),
    [pending, setPending] = useState(null),
    [invalid, setInvalid] = useState(null),
    [message, setMessage] = useState(""),
    [notice, setNotice] = useState(""),
    [options, setOptions] = useState(null),
    [cooldown, setCooldown] = useState(0);
  const busy = pending !== null;
  const lock = useRef(false),
    codeInput = useRef(null),
    emailInput = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    api("/api/auth/options", { signal: controller.signal })
      .then(setOptions)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (stage === "verify") codeInput.current?.focus();
  }, [stage]);
  useEffect(() => {
    if (!cooldown) return;
    const t = setTimeout(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);
  const warning =
    params.get("error") === "d1v_unavailable"
      ? "D1V 登录还未配置，可改用邮箱登录。"
      : params.get("error") === "d1v"
      ? "D1V 登录未成功，请重新尝试。"
      : "";
  async function send(kind) {
    if (lock.current || (kind === "request" && cooldown)) return;
    lock.current = true;
    setPending(kind);
    setInvalid(null);
    setMessage("");
    setNotice("");
    try {
      const address = email.trim();
      if (kind === "request") {
        if (!emailInput.current?.checkValidity() || !address) {
          setInvalid("email");
          setMessage("请输入有效的邮箱地址。");
          emailInput.current?.focus();
          return;
        }
        await api("/api/auth/email/request", {
          method: "POST",
          body: { email: address },
        });
        setEmail(address);
        setCode("");
        setStage("verify");
        setCooldown(60);
        setNotice("请查看邮箱中的验证码。若未收到，也请查看垃圾邮件。");
        codeInput.current?.focus();
      } else {
        if (!/^\d{6}$/.test(code)) {
          setInvalid("code");
          setMessage("请输入邮件中的 6 位验证码。");
          codeInput.current?.focus();
          return;
        }
        await api("/api/auth/email/verify", {
          method: "POST",
          body: { email: address, code },
        });
        window.location.assign(returnTo);
      }
    } catch (e) {
      setMessage(loginError(e));
      if (e.status === 429) setCooldown(Math.min(3600, e.retryAfter || 60));
    } finally {
      lock.current = false;
      setPending(null);
    }
  }
  return (
    <main className="jx-login jx-member-flow">
      <section className="jx-login-card">
        <div className="jx-kicker">
          成员入口
        </div>
        <h1>登录江西 AI 圈</h1>
        <p>第一次来？登录后，用一份简短的自我介绍认识同城伙伴。</p>
        {warning && (
          <p className="jx-notice" role="alert">
            {warning}
          </p>
        )}
        {options?.d1v === false ? (
          <p className="jx-offline">D1V 登录暂不可用</p>
        ) : (
          <a
            className="jx-primary jx-d1v"
            href={
              "/api/auth/d1v/start?returnTo=" + encodeURIComponent(returnTo)
            }
          >
            使用 D1V 登录
          </a>
        )}
        <div className="jx-divider">
          <span>或使用邮箱验证码</span>
        </div>
        {options?.email === false ? (
          <p className="jx-offline">邮箱验证服务暂不可用。</p>
        ) : (
          <form
            className="jx-fields"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              send(stage);
            }}
          >
            <label htmlFor="jx-email">邮箱</label>
            <input
              aria-invalid={invalid === "email"}
              aria-describedby={invalid === "email" ? "jx-login-error" : undefined}
              id="jx-email"
              autoComplete="email"
              ref={emailInput}
              type="email"
              required
              inputMode="email"
              maxLength={254}
              value={email}
              placeholder="name@example.com"
              readOnly={stage === "verify" || busy}
              onChange={(e) => {
                setEmail(e.target.value);
                if (invalid === "email") { setInvalid(null); setMessage(""); }
              }}
            />
            {stage === "verify" && (
              <>
                <label htmlFor="jx-code">邮箱验证码</label>
                <input
                  aria-invalid={invalid === "code"}
                  aria-describedby={[notice && "jx-code-hint", invalid === "code" && "jx-login-error"].filter(Boolean).join(" ") || undefined}
                  id="jx-code"
                  name="code"
                  ref={codeInput}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    if (invalid === "code") { setInvalid(null); setMessage(""); }
                  }}
                  placeholder="6 位数字"
                />
              </>
            )}
            <button
              type="submit"
              className="jx-primary jx-wide"
              disabled={busy || (stage === "request" && cooldown > 0)}
            >
              {pending === "verify" ? "正在验证…"
                : pending === "request" && stage === "request" ? "正在发送…"
                : stage === "verify"
                ? "验证并登录"
                : "发送验证码"}
            </button>
            {stage === "verify" && (
              <div className="jx-buttons">
                <button
                  className="jx-link"
                  type="button"
                  disabled={busy || cooldown > 0}
                  onClick={() => send("request")}
                >
                  {pending === "request" ? "正在发送…" : cooldown
                    ? "重新发送（" + cooldown + " 秒）"
                    : "重新发送验证码"}
                </button>
                <button
                  className="jx-link"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setInvalid(null);
                    setStage("request");
                    setCode("");
                    setNotice("");
                    setMessage("");
                    requestAnimationFrame(() => emailInput.current?.focus());
                  }}
                >
                  更换邮箱
                </button>
              </div>
            )}
          </form>
        )}
        {notice && (
          <p role="status" id="jx-code-hint" className="jx-status">
            {notice}
          </p>
        )}
        {message && (
          <p id="jx-login-error" className="jx-notice" role="alert">
            {message}
          </p>
        )}
        <a className="jx-return" href={returnTo}>
          返回社区
        </a>
      </section>
    </main>
  );
}
