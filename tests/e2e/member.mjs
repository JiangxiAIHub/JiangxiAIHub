import assert from "node:assert/strict";
import { expect as baseExpect } from "playwright/test";
import { cities } from "./routes.mjs";

// Slower CI and cloud workspaces need more than the 5s default to hydrate.
const expect = baseExpect.configure({
  timeout: Number(process.env.E2E_EXPECT_TIMEOUT) || 15000,
});

export async function membership(browser, context, base, mock, guard) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(8000);
  // A short phone viewport approximates the space left by a software keyboard.
  await page.setViewportSize({ width: 375, height: 545 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const url = (path) => base + path;
  const get = async (ctx) => (await ctx.request.get(url("/api/me"))).json();
  const mutate = (ctx, data, method = "PATCH", origin = base) =>
    ctx.request.fetch(url("/api/me/onboarding"), {
      method,
      headers: { Origin: origin, "Content-Type": "application/json" },
      data,
    });
  const dialog = page.getByRole("dialog", { name: /完善入会资料/ });
  // No browser ever visits the live IdP. Only the authorization response is
  // replaced; state/nonce/PKCE/signature and both application cookies stay real.
  // Intercept the LOCAL start URL before any redirect: browser routing callbacks
  // are not guaranteed on later hops of a redirect chain. Read the real API
  // response without following it and pass its flow cookie through unchanged.
  await context.route(base + "/api/auth/d1v/start**", async (route) => {
    const issued = await route.fetch({ maxRedirects: 0 });
    assert.equal(issued.status(), 303);
    const location = mock.authorize(issued.headers().location, base);
    await route.fulfill({
      response: issued,
      headers: { ...issued.headers(), location },
    });
  });
  const signIn = async () => {
    await page.goto(url("/login"));
    const button = page
      .getByRole("link", { name: /D1V/i })
      .or(page.getByRole("button", { name: /D1V/i }))
      .first();
    await button.click();
    await expect(dialog).toBeVisible();
  };
  assert.deepEqual((await get(context)).profile, null);
  assert.equal((await mutate(context, { nickname: "游客" })).status(), 401);
  await signIn();
  assert.ok(
    !page.url().includes("code=") && !page.url().includes("state="),
    "Auth parameters removed from final address"
  );
  assert.equal((await get(context)).profile.completed, false);
  await expect(dialog.locator('[aria-current="step"]')).toContainText(
    "基本信息"
  );
  await dialog.getByRole("button", { name: "下一步" }).click();
  const invalidNick = dialog.getByRole("textbox", { name: /称呼|昵称/ });
  await expect(invalidNick).toBeFocused();
  await expect(invalidNick).toHaveAttribute("aria-invalid", "true");
  await expect(invalidNick).toHaveAttribute("aria-describedby", /jx-err-nickname/);
  await expect(dialog.locator("#jx-err-nickname")).toHaveCSS("animation-name", "none");
  assert.ok(await invalidNick.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }), "Focused invalid field is accessible in a short viewport");
  await dialog.getByText("手机号", { exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "手机号码" })
  ).toHaveAttribute("inputmode", "tel");
  await dialog
    .getByText("微信号", { exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const owner = (await get(context)).user.id;
  const cookie = (await context.cookies(base)).find((c) =>
    c.name.endsWith("jx_session")
  );
  assert.ok(cookie?.httpOnly && cookie.sameSite === "Lax");
  assert.ok(
    !(await page.evaluate(() => document.cookie)).includes("jx_session")
  );
  // Escape must not mark completion or expose member content. Keyboard focus
  // stays in the active dialog and touch view has no horizontal overflow.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    assert.ok(
      await dialog.evaluate((el) => el.contains(document.activeElement)),
      "Tab escaped mandatory dialog"
    );
  }
  await dialog.getByRole("button", { name: "返回填写" }).click();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1
    )
  );
  assert.equal(
    (await mutate(context, {}, "POST")).status(),
    422,
    "Server rejects incomplete completion"
  );
  const staleTab = await context.request.patch(url("/api/me/onboarding"), {
    headers: {
      Origin: base,
      "X-Profile-Owner": "old-account-fixture",
      "If-Match": '"0"',
    },
    data: { nickname: "不同账号" },
  });
  assert.equal(
    staleTab.status(),
    409,
    "Forward stale-tab account guard through both HTTP boundaries"
  );
  const outdated = await context.request.patch(url("/api/me/onboarding"), {
    headers: { Origin: base, "X-Profile-Owner": owner, "If-Match": '"101"' },
    data: { nickname: "过期标签" },
  });
  assert.equal(outdated.status(), 409, "Forward stale-draft revision guard");
  assert.equal(
    (
      await mutate(
        context,
        { nickname: "不应保存" },
        "PATCH",
        "http://other.invalid"
      )
    ).status(),
    403
  );
  assert.equal(
    (
      await mutate(context, { roles: ["creator", "developer", "academic"] })
    ).status(),
    422,
    "Role cap validated on server"
  );
  const nick = "测试青岚",
    wechat = "jx_member_fixture7";
  await dialog.getByRole("textbox", { name: /称呼|昵称/ }).fill(nick);
  await dialog.getByRole("textbox", { name: /微信号/ }).fill(wechat);
  const city = dialog.getByRole("combobox", { name: /家乡/ });
  const choices = (await city.locator("option").allTextContents()).map((x) =>
    x.trim()
  );
  for (const c of cities)
    assert.ok(
      choices.some((x) => x === c || x === c + "市"),
      "Missing city: " + c
    );
  assert.ok(choices.some((x) => x.includes("省外") && x.includes("海外")));
  const value = await city
    .locator("option")
    .evaluateAll(
      (ops) => ops.find((o) => o.textContent.trim().startsWith("宜春")).value
    );
  await city.selectOption(value);
  await dialog.getByRole("button", { name: /下一步/ }).click();
  const academic = dialog.getByRole("checkbox", { name: /高校教师/ });
  await expect(academic).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "你目前的身份是？" })).toBeFocused();
  await expect(dialog.locator('[data-travel="forward"]')).toHaveCSS("animation-name", "none");
  await expect(dialog.locator('.jx-save-receipt')).toHaveAttribute("data-state", "saved");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(dialog.locator('[aria-current="step"]')).toContainText(
    "当前身份"
  );
  await expect
    .poll(async () => (await get(context)).profile.nickname)
    .toBe(nick);
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(academic).toBeVisible();
  await expect(dialog.locator(".jx-save-receipt")).toHaveText("已接上次草稿");
  const initial = await get(context);
  assert.equal(initial.profile.contactValue, wechat);
  assert.equal(initial.profile.completed, false);
  await dialog.getByRole("button", { name: "稍后填写" }).click();
  await dialog.getByRole("button", { name: /保存并退出/ }).click();
  await expect.poll(async () => (await get(context)).user).toBeNull();
  await expect(dialog).toHaveCount(0);
  // A distinct account signs in via the actual email UI. No shortcuts or
  // shared storage; only the external delivery of the message is simulated.
  const other = await browser.newContext({
    colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
  });
  await guard(other);
  try {
    const alt = await other.newPage();
    const email = "another-member@example.test";
    await alt.goto(url("/login"));
    await alt.getByRole("button", { name: /发送验证码/ }).click();
    const emailField = alt.getByRole("textbox", { name: /邮箱/ }).first();
    await expect(emailField).toBeFocused();
    await expect(emailField).toHaveAttribute("aria-invalid", "true");
    await expect(emailField).toHaveAttribute("aria-describedby", "jx-login-error");
    await emailField.fill(email);
    await expect(emailField).toHaveAttribute("aria-invalid", "false");
    await alt.getByRole("button", { name: /发送验证码/ }).click();
    await expect.poll(() => mock.mail.has(email)).toBe(true);
    const codeField = alt.getByRole("textbox", { name: /验证码/ });
    await expect(codeField).toBeFocused();
    await expect(codeField).toHaveAttribute("aria-describedby", "jx-code-hint");
    await alt.getByRole("button", { name: /验证并登录/ }).click();
    await expect(codeField).toHaveAttribute("aria-invalid", "true");
    await expect(codeField).toHaveAttribute("aria-describedby", "jx-login-error");
    await alt
      .getByRole("textbox", { name: /验证码/ })
      .fill(mock.mail.get(email));
    await alt.getByRole("button", { name: /验证并登录/ }).click();
    // The dialog opens after hydration; allow slower CI/workspace machines.
    await expect(alt.getByRole("dialog", { name: /完善入会资料/ })).toBeVisible(
      { timeout: 20000 }
    );
    const state = await get(other);
    assert.notEqual(state.user.id, owner);
    assert.equal(state.profile.nickname, "");
    assert.equal(state.profile.contactValue, "");
    assert.ok(!(await alt.content()).includes(wechat));
  } finally {
    await other.close();
  }
  await signIn();
  assert.equal((await get(context)).user.id, owner);
  await expect(academic).toBeVisible();
  await academic.check();
  await dialog.getByRole("textbox", { name: /院校/ }).fill("合成测试大学");
  const otherRole = dialog.getByRole("checkbox", { name: /其他/ });
  await otherRole.check();
  await dialog.getByRole("textbox", { name: /其他身份/ }).fill("社区志愿者");
  const unselected = dialog.getByRole("checkbox", { name: /开发者/ });
  if (await unselected.isEnabled()) await unselected.click();
  await expect(dialog.locator("input[type=checkbox]:checked")).toHaveCount(2);
  await dialog.getByRole("button", { name: /下一步/ }).click();
  const intro = "在宜春做社区活动，想认识同城同行，找伙伴一起参加赣客松。";
  await dialog.getByRole("textbox", { name: /自我介绍/ }).fill(intro);
  await dialog.getByRole("button", { name: /完成入会资料/ }).click();
  await expect(dialog).toHaveCount(0);
  const done = (await get(context)).profile;
  assert.equal(done.completed, true);
  assert.equal(done.introduction, intro);
  assert.equal(done.school, "合成测试大学");
  assert.equal(done.otherRole, "社区志愿者");
  await page.reload();
  await expect(dialog).toHaveCount(0);
  // Fully signed out/re-authenticated account must not restart onboarding.
  const out = await context.request.post(url("/api/auth/logout"), {
    headers: { Origin: base },
    data: {},
  });
  assert.equal(out.status(), 200);
  await page.goto(url("/login"));
  await page
    .getByRole("link", { name: /D1V/i })
    .or(page.getByRole("button", { name: /D1V/i }))
    .first()
    .click();
  await expect
    .poll(async () => (await get(context)).profile?.completed)
    .toBe(true);
  await expect(dialog).toHaveCount(0);
  const website = await page.content();
  assert.ok(!website.includes("unused-fixture-upstream-token"));
  for (const token of mock.responses) assert.ok(!website.includes(token));
  const anon = await browser.newContext({
    colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
  });
  await guard(anon);
  try {
    const privateMe = await anon.request.get(url("/api/me"));
    assert.match(privateMe.headers()["cache-control"], /no-store/);
    assert.equal((await privateMe.json()).user, null);
    for (const path of ["/", "/about", "/login"]) {
      const html = await (await anon.request.get(url(path))).text();
      assert.ok(
        !html.includes(wechat) && !html.includes(intro),
        "Private profile in public SSR"
      );
    }
  } finally {
    await anon.close();
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log(
    "PASS memberships: D1V + email, provider exchange and HTTP-only sessions, valid/invalid/foreign-origin writes, 12 hometown choices, role cap/conditionals, mobile keyboard dialog, refresh + interrupted sign-in resume, cross-account isolation, completed sign-in, private data not in public HTML"
  );
}
