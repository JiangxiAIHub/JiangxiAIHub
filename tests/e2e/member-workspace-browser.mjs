import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect as baseExpect } from "playwright/test";
const expect = baseExpect.configure({ timeout: 12000 });
async function signed(ctx, base, mock, subject, email) {
  const start = await ctx.request.get(
    base + "/api/auth/d1v/start?returnTo=%2Fworkspace",
    { maxRedirects: 0 }
  );
  assert.equal(start.status(), 303);
  const back = await ctx.request.get(
    mock.authorize(start.headers().location, base, subject, {
      email,
      verified: true,
    }),
    { maxRedirects: 0 }
  );
  assert.equal(back.status(), 303);
  return (await (await ctx.request.get(base + "/api/me")).json()).user;
}
export async function memberWorkspace(browser, base, mock, guard) {
  const create = async (opts) => {
    const c = await browser.newContext(opts);
    await guard(c);
    return c;
  };
  const member = await create({
      viewport: { width: 1360, height: 940 },
      colorScheme: "light",
    }),
    admin = await create({ viewport: { width: 1000, height: 900 } }),
    guest = await create({ viewport: { width: 360, height: 740 } });
  const requests = [],
    errors = [],
    dir = process.env.JX_WORKSPACE_SCREENSHOTS;
  async function screen(page, name) {
    if (dir) {
      await mkdir(dir, { recursive: true });
      await page.screenshot({
        path: path.join(dir, name + ".png"),
        animations: "disabled",
      });
    }
  }
  try {
    const page = await member.newPage(),
      review = await admin.newPage(),
      anon = await guest.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    review.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => requests.push(new URL(r.url()).pathname));
    await anon.goto(base + "/workspace?tab=mine");
    assert.equal(new URL(anon.url()).pathname, "/login");
    assert.equal(
      new URL(anon.url()).searchParams.get("returnTo"),
      "/workspace?tab=mine"
    );
    const uid = await signed(
      member,
      base,
      mock,
      "workspace-ui-member",
      "workspace-ui@example.test"
    );
    const reviewer = await signed(
      admin,
      base,
      mock,
      "workspace-ui-admin",
      "workspace-moderator@example.test"
    );
    assert.ok(reviewer.admin);
    await page.goto(base + "/workspace");
    await expect(
      page.getByRole("dialog", { name: /完善入会资料/ })
    ).toBeVisible();
    const fields = {
      nickname: "小赣",
      contactType: "wechat",
      contactValue: "fixture_only_contact",
      hometown: "南昌",
      roles: ["developer"],
      introduction: "合成账号验收专用资料，不参与公开名录。",
    };
    assert.equal(
      (
        await member.request.post(base + "/api/me/onboarding", {
          headers: { Origin: base },
          data: fields,
        })
      ).status(),
      200
    );
    await page.goto(base + "/workspace?tab=events");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "投稿活动" })).toBeVisible();
    // A moderator can still put an auto-approved member on hold.
    const first = (await (await admin.request.get(base + "/api/admin/members/" + uid.id)).json()).member;
    assert.equal(first.status, "approved");
    assert.equal((await admin.request.patch(base + "/api/admin/members/" + uid.id, {
      headers: { Origin: base, "X-Profile-Owner": reviewer.id, "If-Match": '"' + first.reviewRevision + '"' },
      data: { status: "pending", confirm: true },
    })).status(), 200);
    await page.reload();
    await expect(page.getByText(/入会审核中 · 可以浏览/)).toBeVisible();
    await expect(page.getByRole("link", { name: "投稿活动" })).toHaveCount(0);
    await page.goto(base + "/workspace?tab=submit-event");
    await expect(page.getByRole("button", { name: "提交审核" })).toHaveCount(0);
    const details = await (
      await admin.request.get(base + "/api/admin/members/" + uid.id)
    ).json();
    const approved = await admin.request.patch(
      base + "/api/admin/members/" + uid.id,
      {
        headers: {
          Origin: base,
          "X-Profile-Owner": reviewer.id,
          "If-Match": '"' + details.member.reviewRevision + '"',
        },
        data: { status: "approved", confirm: true },
      }
    );
    assert.equal(approved.status(), 200);

    await page.goto(base + "/");
    await page.getByRole("button", { name: "账号菜单" }).click();
    await page.getByRole("link", { name: "会员工作台", exact: true }).click();
    await expect(page.locator(".ms-workspace")).toHaveAttribute(
      "data-ready",
      "true"
    );
    await expect(page.getByText("已通过入会审核")).toBeVisible();
    const sidebar = page.getByRole("navigation", { name: "会员栏目" });
    await expect(sidebar).toBeVisible();
    await expect(page.getByRole("link", { name: "管理后台" })).toHaveCount(0);
    // The real section title is the only H1. The global account menu and the
    // labelled sidebar remain actionable without a second identity strip.
    const desk = page.getByRole("main");
    await expect(desk.getByRole("heading", { level: 1 })).toHaveText("概览");
    await expect(desk.getByText(/成员空间|栏目导航/)).toHaveCount(0);
    await expect(desk.getByRole("link", { name: "个人资料设置", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "账号菜单" })).toBeVisible();
    await screen(page, "workspace-desktop-light");
    await sidebar.getByRole("link", { name: "个人资料", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(desk.getByRole("heading", { name: "个人资料", level: 1 })).toBeFocused();
    await expect(desk.getByRole("button", { name: "隐私设置", exact: true })).toBeVisible();
    const catalogs = [
      ["活动与共学", "events"],
      ["同城圈", "cities"],
      ["同行名录", "people"],
      ["项目与共创", "projects"],
      ["学习资源", "resources"],
    ];
    const rowCounts = {};
    for (const [label, key] of catalogs) {
      await sidebar.getByRole("link", { name: label, exact: true }).click();
      await expect(
        page.getByRole("heading", { name: label, level: 1 })
      ).toBeFocused();
      const rows = page.locator(".ms-records>li");
      await expect(rows.first()).toBeVisible();
      rowCounts[key] = await rows.count();
      assert.ok(
        !(await page.locator(".ms-panel").innerText()).includes(
          fields.contactValue
        )
      );
    }
    await sidebar
      .getByRole("link", { name: "活动与共学", exact: true })
      .click();
    await page.getByRole("link", { name: /投稿活动/ }).click();
    const itemTitle = "图书馆 AI 共读小组",
      projectTitle = "本地社区知识图谱";
    await page.getByLabel("活动名称").fill(itemTitle);
    await page.getByLabel("城市", { exact: true }).fill("南昌");
    await page.getByLabel("活动日期").fill("2027-01-16");
    await page
      .getByLabel("活动介绍")
      .fill("面向社区成员的开源读书交流，现场拆解一个小项目。");
    // One simulated lost response after a real successful POST: recovery must
    // not publish twice and must not discard the draft.
    let dropped = false;
    await page.route("**/api/member/submissions", async (route) => {
      if (route.request().method() !== "POST" || dropped)
        return route.continue();
      dropped = true;
      const accepted = await route.fetch();
      assert.equal(accepted.status(), 201);
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: "{}",
      });
    });
    await page.getByRole("button", { name: "提交审核" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("活动名称")).toHaveValue(itemTitle);
    await page.getByRole("button", { name: "提交审核" }).click();
    await expect(
      page.getByRole("heading", { name: /投稿已提交/ })
    ).toBeVisible();
    await page.getByRole("link", { name: /查看我的投稿/ }).click();
    await expect(page.getByText(itemTitle, { exact: true })).toBeVisible();
    await expect(page.locator(".ms-records>li")).toHaveCount(1);
    await sidebar
      .getByRole("link", { name: "项目与共创", exact: true })
      .click();
    await page.getByRole("link", { name: /提交共创提案/ }).click();
    await page.getByLabel("提案标题").fill(projectTitle);
    await page.getByLabel("城市", { exact: true }).fill("不限城市");
    await expect(page.getByLabel("活动日期")).toHaveCount(0);
    await page
      .getByLabel("提案介绍")
      .fill("寻找对开放数据有兴趣的伙伴，共同整理社区活动知识图谱。");
    await page.getByRole("button", { name: "提交审核" }).click();
    await expect(
      page.getByRole("heading", { name: /投稿已提交/ })
    ).toBeVisible();
    // Real permission boundaries: no admin calls from the member page. Anonymous
    // public pages cannot see even the titles until the moderator publishes.
    assert.ok(!requests.some((p) => p.startsWith("/api/admin/")));
    for (const [p, t] of [
      ["/events", itemTitle],
      ["/solutions", projectTitle],
    ]) {
      await anon.goto(base + p);
      await expect(anon.getByText(t, { exact: true })).toHaveCount(0);
    }
    await review.goto(base + "/");
    await review.getByRole("button", { name: "账号菜单" }).click();
    await expect(
      review.getByRole("link", { name: "会员工作台", exact: true })
    ).toBeVisible();
    await review.getByRole("link", { name: "管理后台", exact: true }).click();
    await review.getByRole("link", { name: /活动投稿|社区投稿/ }).click();
    for (const title of [itemTitle, projectTitle]) {
      const item = review.locator(".ms-records>li").filter({ hasText: title });
      await item.getByRole("button", { name: "发布", exact: true }).click();
      await item.getByRole("button", { name: "取消" }).click();
      await expect(
        item.getByRole("button", { name: "发布", exact: true })
      ).toBeFocused();
      await item.getByRole("button", { name: "发布", exact: true }).click();
      await item.getByRole("button", { name: "确认发布" }).click();
      await expect(item).toHaveCount(0);
    }
    for (const [p, t, tab] of [
      ["/events", itemTitle, "events"],
      ["/solutions", projectTitle, "projects"],
    ]) {
      await anon.goto(base + p);
      await expect(anon.getByRole("heading", { name: t })).toBeVisible();
      assert.ok(
        !(await anon.locator("main").innerText()).includes(fields.contactValue)
      );
      await page.goto(base + "/workspace?tab=" + tab);
      await expect(
        page.getByRole("link", { name: new RegExp(t) })
      ).toBeVisible();
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.goto(base + "/workspace?tab=mine");
    await expect(page.locator(".ms-mobile-nav")).toBeVisible();
    await expect(page.locator(".ms-records>li")).toHaveCount(2);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1
      ),
      "mobile overflow"
    );
    assert.equal(
      await page
        .locator(".ms-nav-group a")
        .first()
        .evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s"
    );
    await expect(desk.getByRole("heading", { level: 1 })).toHaveText("我的投稿");
    await expect(desk.getByText(/成员空间|栏目导航/)).toHaveCount(0);
    await screen(page, "workspace-mobile-dark");
    const menu = page.locator(".ms-mobile-nav summary");
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(sidebar).toBeVisible();
    await sidebar
      .getByRole("link", { name: "活动与共学", exact: true })
      .focus();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await menu.click();
    await sidebar
      .getByRole("link", { name: "活动与共学", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "活动与共学", level: 1 })
    ).toBeFocused();
    await expect(page.locator(".ms-mobile-nav")).not.toHaveAttribute(
      "open",
      ""
    );
    await page.getByRole("link", { name: /投稿活动/ }).click();
    await screen(page, "workspace-mobile-form-dark");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1
      )
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS member workspace: sign-in return, onboarding, member/admin menu, read-only pending, CMS rows " +
        JSON.stringify(rowCounts) +
        ", draft retry + idempotency, 2 moderated publications, mobile dark keyboard/focus/reduced-motion."
    );
  } finally {
    await Promise.all([member.close(), admin.close(), guest.close()]);
  }
}
