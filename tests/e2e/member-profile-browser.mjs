import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect as baseExpect } from "playwright/test";
const expect = baseExpect.configure({ timeout: 15000 });

async function sign(ctx, base, mock, subject, email) {
  const start = await ctx.request.get(
    base + "/api/auth/d1v/start?returnTo=%2Fworkspace%3Ftab%3Dprofile",
    { maxRedirects: 0 }
  );
  assert.equal(start.status(), 303);
  const done = await ctx.request.get(
    mock.authorize(start.headers().location, base, subject, {
      email,
      verified: true,
    }),
    { maxRedirects: 0 }
  );
  assert.equal(done.status(), 303);
  return (await (await ctx.request.get(base + "/api/me")).json()).user;
}
export async function memberProfileBrowser(browser, base, mock, guard) {
  const make = async (opts = {}) => {
    const c = await browser.newContext(opts);
    await guard(c);
    return c;
  };
  const self = await make({
    viewport: { width: 1360, height: 960 },
    colorScheme: "light",
  });
  const other = await make({
    viewport: { width: 390, height: 820 },
    colorScheme: "dark",
  });
  const reviewer = await make(),
    anon = await make();
  const dir = process.env.JX_PROFILE_SCREENSHOTS;
  async function screen(page, name) {
    if (dir) {
      await mkdir(dir, { recursive: true });
      await page.screenshot({
        path: path.join(dir, name + ".png"),
        animations: "disabled",
      });
    }
  }
  const privateContact = "fixture_priv_contact";
  const title = "赣小星";
  const initial = {
    nickname: title,
    contactType: "wechat",
    contactValue: privateContact,
    hometown: "九江",
    roles: ["developer"],
    introduction: "平时在学习开源技术，想找伙伴参与江西同城 AI 实践。",
  };
  const target = "/workspace?tab=profile",
    endpoint = "/api/member/profile";
  const apiRead = async (ctx) =>
    await (await ctx.request.get(base + endpoint)).json();
  const errors = [];
  try {
    const page = await self.newPage(),
      viewer = await anon.newPage(),
      admin = await reviewer.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    viewer.on("pageerror", (e) => errors.push(e.message));
    const user = await sign(
      self,
      base,
      mock,
      "profile-browser-user",
      "profile-browser-self@example.test"
    );
    const another = await sign(
      other,
      base,
      mock,
      "profile-browser-other",
      "profile-browser-other@example.test"
    );
    const mod = await sign(
      reviewer,
      base,
      mock,
      "profile-browser-mod",
      "profile-moderator@example.test"
    );
    assert.equal(mod.admin, true);
    await page.goto(base + target);
    await expect(
      page.getByRole("dialog", { name: /完善入会资料/ })
    ).toBeVisible();
    assert.equal(
      (
        await self.request.post(base + "/api/me/onboarding", {
          headers: { Origin: base },
          data: initial,
        })
      ).status(),
      200
    );
    assert.equal(
      (
        await other.request.post(base + "/api/me/onboarding", {
          headers: { Origin: base },
          data: {
            ...initial,
            nickname: "另一个合成成员",
            contactValue: "fixture_other",
          },
        })
      ).status(),
      200
    );
    await page.goto(base + target);
    await expect(
      page.getByRole("heading", { name: "个人资料", level: 1 })
    ).toBeVisible();
    const opener = page.getByRole("button", { name: "隐私设置", exact: true });
    await opener.click();
    let modal = page.getByRole("dialog", { name: "隐私设置" });
    const publishSwitch = () =>
      modal.getByRole("switch", { name: /公开个人主页/ });
    await expect(publishSwitch()).toBeDisabled();
    await expect(
      modal.getByRole("checkbox", { name: /微信号/ })
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
    const record = (
      await (
        await reviewer.request.get(base + "/api/admin/members/" + user.id)
      ).json()
    ).member;
    assert.equal(
      (
        await reviewer.request.patch(base + "/api/admin/members/" + user.id, {
          headers: {
            Origin: base,
            "If-Match": '"' + record.reviewRevision + '"',
            "X-Profile-Owner": mod.id,
          },
          data: { status: "approved", confirm: true },
        })
      ).status(),
      200
    );
    await page.reload();
    const avatarBefore = (await apiRead(self)).preferences.avatarPreset;
    assert.match(avatarBefore, /^cloud-cat-(0[1-9]|1[012])$/);
    await expect(
      page.locator(".jx-avatar-trigger [data-avatar-preset]")
    ).toHaveAttribute("data-avatar-preset", avatarBefore);
    await expect(page.locator(".mp-avatar-options input")).toHaveCount(12);
    const newPreset =
      avatarBefore === "cloud-cat-04" ? "cloud-cat-07" : "cloud-cat-04";
    await page
      .locator('input[name="avatar"][value="' + newPreset + '"]')
      .check();
    await page.getByRole("button", { name: "保存头像" }).click();
    await expect(page.getByText("头像已更新。")).toBeVisible();
    await expect(
      page.locator(".jx-avatar-trigger [data-avatar-preset]")
    ).toHaveAttribute("data-avatar-preset", newPreset);
    await page.reload();
    await expect(
      page.locator(".mp-identity-box [data-avatar-preset]")
    ).toHaveAttribute("data-avatar-preset", newPreset);
    const otherState = await apiRead(other);
    assert.equal(otherState.profile.nickname, "另一个合成成员");
    assert.equal(otherState.preferences.revision, 0);
    await page.locator("#mp-nickname").fill("赣小星 · 研发");
    await page.getByLabel("家乡", { exact: true }).selectOption("南昌");
    await page.getByRole("checkbox", { name: /高校教师/ }).check();
    await page.getByLabel("院校名称（选填）").fill("合成学院");
    await page.getByRole("button", { name: "保存个人资料" }).click();
    await expect(page.getByText(/个人资料已保存/)).toBeVisible();
    const edited = await apiRead(self);
    assert.equal(edited.membership, "approved");
    assert.equal(edited.profile.hometown, "南昌");
    assert.equal(edited.profile.school, "合成学院");
    assert.equal(edited.preferences.published, false);
    assert.equal(edited.preferences.publicId, null);
    await expect(page.getByRole("link", { name: /查看公开主页/ })).toHaveCount(
      0
    );
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await screen(page, "JiangxiAIHub-Profile-Edit-Light");
    await page.locator("#mp-nickname").scrollIntoViewIfNeeded();
    await page.evaluate(() =>
      window.scrollTo(
        0,
        document.getElementById("mp-nickname").getBoundingClientRect().top +
          scrollY -
          130
      )
    );
    await screen(page, "JiangxiAIHub-Profile-Form-Light");
    await opener.click();
    await expect(modal.getByRole("switch")).toBeEnabled();
    await expect(
      modal.getByRole("checkbox", { name: /微信号/ })
    ).not.toBeChecked();
    await publishSwitch().check();
    await modal.getByRole("checkbox", { name: /称呼/ }).check();
    await modal.getByRole("checkbox", { name: /头像/ }).check();
    await modal.getByRole("checkbox", { name: /家乡/ }).check();
    await modal.getByRole("checkbox", { name: /自我介绍/ }).check();
    await modal.getByRole("checkbox", { name: /微信号/ }).check();
    await expect(
      modal.getByRole("button", { name: "保存隐私设置" })
    ).toBeDisabled();
    await expect(
      modal.getByRole("checkbox", { name: /我确认愿意/ })
    ).toBeVisible();
    await modal.getByRole("checkbox", { name: /微信号/ }).uncheck();
    await screen(page, "JiangxiAIHub-Profile-Privacy-Light");
    await modal.getByRole("button", { name: "保存隐私设置" }).click();
    await expect(opener).toBeFocused();
    await expect(
      page.getByRole("link", { name: /查看公开主页/ })
    ).toBeVisible();
    const publicPath = await page
      .getByRole("link", { name: /查看公开主页/ })
      .getAttribute("href");
    await self.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: base,
    });
    await page.getByRole("button", { name: "复制链接" }).click();
    await expect(page.getByText("个人主页链接已复制。")).toBeVisible();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      base + publicPath
    );
    const pub = await viewer.goto(base + publicPath);
    assert.equal(pub.status(), 200);
    assert.match(pub.headers()["cache-control"], /no-store/);
    await expect(
      viewer.getByRole("heading", { name: "赣小星 · 研发" })
    ).toBeVisible();
    await expect(viewer.locator(".mp-card")).toContainText("南昌");
    await expect(viewer.locator(".mp-card")).toContainText(
      initial.introduction
    );
    await expect(viewer.locator(".mp-card")).not.toContainText(privateContact);
    assert.ok(
      !(await pub.text()).includes(user.id),
      "public SSR is not allowed to reveal auth user ID"
    );
    assert.ok(
      !(await pub.text()).includes("profile-browser-self@example.test")
    );
    assert.ok(!(await pub.text()).includes("合成学院"));
    await viewer.setViewportSize({ width: 1100, height: 880 });
    await screen(viewer, "JiangxiAIHub-Profile-Public-Light");
    // Explicit contact consent; test the published contact reaches the real public
    // path, then change its value and verify automatic field-level revocation.
    await opener.click();
    await modal.getByRole("checkbox", { name: /微信号/ }).check();
    await modal.getByRole("checkbox", { name: /我确认愿意/ }).check();
    await modal.getByRole("button", { name: "保存隐私设置" }).click();
    await expect(
      page.getByRole("link", { name: /查看公开主页/ })
    ).toBeVisible();
    await viewer.reload();
    await expect(viewer.locator(".mp-card")).toContainText(privateContact);
    await page.locator("#mp-contactValue").fill("fixture_new_contact");
    await page.getByRole("button", { name: "保存个人资料" }).click();
    await expect(page.getByText(/个人资料已保存/)).toBeVisible();
    const after = await apiRead(self);
    assert.equal(after.preferences.visibility.wechat, false);
    await viewer.reload();
    await expect(viewer.locator(".mp-card")).not.toContainText(
      "fixture_new_contact"
    );
    await expect(viewer.locator(".mp-card")).not.toContainText(privateContact);
    // Dark phone layout, modal is keyboard-contained and scrollable.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.goto(base + target);
    await expect(page.locator(".mp-avatar-options")).toBeVisible();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1
      )
    );
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await screen(page, "JiangxiAIHub-Profile-Mobile-Dark");
    await opener.click();
    await expect(modal).toBeVisible();
    await expect(
      modal.getByRole("checkbox", { name: /微信号/ })
    ).not.toBeChecked();
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press(i < 12 ? "Tab" : "Shift+Tab");
      assert.ok(
        await modal.evaluate((el) => el.contains(document.activeElement))
      );
    }
    assert.ok(
      await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    );
    assert.equal(
      await modal
        .locator("button")
        .first()
        .evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s"
    );
    await screen(page, "JiangxiAIHub-Profile-Privacy-Dark");
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
    await opener.click();
    await publishSwitch().uncheck();
    await modal.getByRole("button", { name: "保存隐私设置" }).click();
    await expect(page.getByRole("link", { name: /查看公开主页/ })).toHaveCount(
      0
    );
    assert.equal((await viewer.goto(base + publicPath)).status(), 404);
    await expect(
      viewer.getByRole("heading", { name: /找不到这个个人主页/ })
    ).toBeVisible();
    const otherPage = await other.newPage();
    await otherPage.goto(base + target);
    await expect(otherPage.locator("#mp-nickname")).toHaveValue(
      "另一个合成成员"
    );
    await admin.goto(base + "/");
    await admin.getByRole("button", { name: "账号菜单" }).click();
    await expect(admin.getByRole("link", { name: "管理后台" })).toBeVisible();
    assert.deepEqual(errors, []);
    console.log(
      "PASS profile Chromium: stable avatar/12 presets, old onboarding/approval, all own profile save, explicit consent/whitelist, changed contact revoked, actual public/withdrawn 200/404, owner isolation, responsive dark modal and keyboard focus."
    );
  } finally {
    await Promise.all([
      self.close(),
      other.close(),
      reviewer.close(),
      anon.close(),
    ]);
  }
}
