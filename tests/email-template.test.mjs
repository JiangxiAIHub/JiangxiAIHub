import test from "node:test";
import assert from "node:assert/strict";
import { renderLoginCodeEmail } from "../apps/api/src/auth/email-template.mjs";
import { createAuth } from "../apps/api/src/auth/index.mjs";
import { openDatabase } from "../apps/api/src/db.mjs";

test("HTML and plaintext keep one copyable code, including leading zeros", () => {
  const { html, text } = renderLoginCodeEmail("004206", 10);
  for (const part of [html, text]) {
    assert.equal(part.split("004206").length, 2);
    for (const fragment of ["江西 AI 圈", "登录验证码", "10 分钟内有效", "请勿", "若非本人操作"])
      assert.ok(part.includes(fragment));
  }
  assert.match(html, />004206<\/p>/);
  assert.match(text, /\n004206\n/);
  assert.match(html, /<html lang="zh-CN">/);
  assert.doesNotMatch(html, /\b(?:https?:|src=|href=|url\(|<script|<img|<form|@import|<iframe)/i);
});

test("only the numeric OTP and a whole-minute lifetime can enter the template", () => {
  for (const value of ["<b>123", "12&345", "12345\n", "123 456", "１２３４５６", 123456])
    assert.throws(() => renderLoginCodeEmail(value, 10), TypeError);
  for (const ttl of [0, -1, 1.5, NaN, "10</td>"])
    assert.throws(() => renderLoginCodeEmail("004206", ttl), TypeError);
});

test("mock Resend receives both representations of the issued code and the stored expiry", async (t) => {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  const origin = "https://community.example.test";
  const recipient = "test.member@example.test";
  const now = 1_800_000_000;
  const captured = [];
  const auth = await createAuth({
    db, clock: () => now,
    env: {
      PUBLIC_ORIGIN: origin, AUTH_SECRET: "test-fixture-only-".repeat(3),
      RESEND_FROM_EMAIL: "sender@example.test", RESEND_API_KEY: "fixture-not-real",
    },
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://api.resend.com/emails");
      assert.equal(init.method, "POST");
      captured.push(JSON.parse(init.body));
      return Response.json({ id: "fixture-only" });
    },
  });
  const call = (path, body) => auth.route(new Request(origin + "/api/auth/email/" + path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  assert.equal((await call("request", { email: recipient })).status, 202);
  assert.equal(captured.length, 1);
  const [payload] = captured;
  const code = payload.text.match(/^([0-9]{6})$/m)?.[1];
  assert.ok(code);
  assert.deepEqual(payload.to, [recipient]);
  assert.equal(payload.from, "sender@example.test");
  assert.equal(payload.subject, "江西 AI 社区登录验证码");
  const row = await db.prepare("SELECT expires FROM auth_email_codes").get();
  const minutes = (row.expires - now) / 60;
  assert.equal(minutes, 10);
  assert.deepEqual({ text: payload.text, html: payload.html }, renderLoginCodeEmail(code, minutes));
  assert.ok(!payload.html.includes(recipient) && !payload.text.includes(recipient));
  assert.equal((await call("verify", { email: recipient, code })).status, 200);
});
