import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { adminEmail } from "./admin.mjs";

// Only authenticated, synthetic accounts in the loopback fixture. Measure a
// real click -> ARIA selection and settled data independently; only the
// route's own Remix response is delayed. No production accounts or telemetry.
export async function verifyPanelNavigation(
  browser,
  base,
  mock,
  guard,
  resetAdmin
) {
  const baseline = process.env.JX_PANEL_BASELINE === "1";
  const times = [];
  for (const mobile of [false, true]) {
    const ctx = await browser.newContext({
      viewport: mobile
        ? { width: 375, height: 812 }
        : { width: 1300, height: 900 },
      reducedMotion: "reduce",
      colorScheme: mobile ? "dark" : "light",
      isMobile: mobile,
      hasTouch: mobile,
    });
    await guard(ctx);
    try {
      const start = await ctx.request.get(
        base + "/api/auth/d1v/start?returnTo=%2Fadmin",
        { maxRedirects: 0 }
      );
      const auth = await ctx.request.get(
        mock.authorize(start.headers().location, base, "qa-browser-admin", {
          email: adminEmail,
          verified: true,
        }),
        { maxRedirects: 0 }
      );
      assert.equal(auth.status(), 303);
      assert.equal(
        (await (await ctx.request.get(base + "/api/me")).json()).user.admin,
        true
      );
      if (!baseline) {
        const crossed = await ctx.request.get(base + "/api/admin/content", {
          headers: { "X-Profile-Owner": "other-fixture-account" },
        });
        assert.equal(crossed.status(), 409);
        assert.equal((await crossed.json()).error, "account_changed");
      }
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on("pageerror", (e) => pageErrors.push(e.message));
      // Mock only additional latency, never replace an auth or content response.
      const ms = 480;
      let gate;
      await page.route(
        (url) =>
          /^(routes\/admin|routes\/workspace)$/.test(
            url.searchParams.get("_data") || ""
          ),
        async (route) => {
          await Promise.all([gate, new Promise((r) => setTimeout(r, ms))]);
          try {
            await route.continue();
          } catch (e) {
            if (!/closed|handled|canceled|aborted/i.test(e.message)) throw e;
          }
        }
      );
      for (const [path, area, startTab, nextTab, heading] of [
        ["/admin", ".jx-admin-sidebar", "members", "config", "站点配置"],
        ["/workspace", ".ms-aside", "overview", "events", "活动与共学"],
      ]) {
        await page.goto(base + path + "?tab=" + startTab, {
          waitUntil: "networkidle",
        });
        if (path === "/workspace")
          await page.locator('[data-ready="true"]').waitFor();
        const marker = await page
          .locator(area)
          .evaluate((el) => (el.dataset.instance = Math.random().toString(36)));
        const nav = page.locator(area);
        const link = (id) =>
          nav.locator('a[href="' + path + "?tab=" + id + '"]:visible').first();
        async function openMenu() {
          if (mobile && path === "/workspace") {
            const details = nav.locator("details");
            if ((await details.getAttribute("open")) === null)
              await details.locator("summary").click();
          }
        }
        await openMenu();
        await page.evaluate(
          ({ area, nextTab }) => {
            window.__panelTiming = {};
            document.addEventListener(
              "click",
              () => {
                const t = performance.now(),
                  log = window.__panelTiming;
                function check() {
                  if (
                    document.querySelector(
                      area +
                        ' a[href$="?tab=' +
                        nextTab +
                        '"][aria-current="page"]'
                    )
                  )
                    log.selected ??= performance.now() - t;
                  if (document.querySelector("[data-panel-loading]"))
                    log.feedback ??= performance.now() - t;
                  if (
                    new URL(location.href).searchParams.get("tab") ===
                      nextTab &&
                    !document.querySelector("[data-panel-loading]")
                  )
                    log.committed ??= performance.now() - t;
                  if (log.committed == null && performance.now() - t < 10000)
                    requestAnimationFrame(check);
                }
                requestAnimationFrame(check);
              },
              { once: true, capture: true }
            );
          },
          { area, nextTab }
        );
        // Keep the response gated independently of machine speed until the UI
        // state is checked (in baseline mode the gate is unnecessary).
        let release;
        if (!baseline)
          gate = new Promise((r) => {
            release = r;
          });
        await link(nextTab).focus();
        if (mobile) await link(nextTab).tap();
        else await page.keyboard.press("Enter");
        if (!baseline) {
          await expect(
            page.locator("[data-panel-loading]").first()
          ).toBeVisible();
          await expect(
            page.getByRole("heading", { name: heading, exact: true }).first()
          ).toBeVisible();
          assert.equal(await page.locator("[data-route-progress]").count(), 0);
          if (path === "/admin")
            assert.equal(
              await page.getByRole("button", { name: "刷新数据" }).count(),
              0
            );
          else
            assert.equal(
              await page.getByRole("heading", { name: "从这里开始" }).count(),
              0
            );
          release();
          gate = undefined;
        }
        await expect(page).toHaveURL(base + path + "?tab=" + nextTab);
        await expect(
          page.getByRole("heading", { name: heading, exact: true }).first()
        ).toBeVisible();
        await page.waitForFunction(
          () => window.__panelTiming.committed != null
        );
        const timing = await page.evaluate(() => window.__panelTiming);
        if (!baseline) {
          assert.ok(timing.selected < timing.committed - 200);
          assert.ok(timing.feedback < timing.committed - 200);
        }
        times.push({ path, mobile, ...timing });
        assert.equal(await nav.getAttribute("data-instance"), marker);
        if (!baseline) {
          // Overlapping intents, history, direct reload, and a stale slow
          // response must not overwrite the last selected destination.
          const [b, c] =
            path === "/admin"
              ? ["media", "migration"]
              : ["people", "resources"];
          const expected = path === "/admin" ? "数据导入" : "学习资源";
          await openMenu();
          await link(b).click();
          await openMenu();
          await link(c).click();
          await expect(
            page.getByRole("heading", { name: expected, exact: true }).first()
          ).toBeVisible();
          await expect(page).toHaveURL(base + path + "?tab=" + c);
          await page.waitForTimeout(ms + 80);
          assert.equal(await nav.getAttribute("data-instance"), marker);
          assert.ok(
            (
              await nav
                .locator('[aria-current="page"]')
                .first()
                .getAttribute("href")
            ).endsWith(c)
          );
          await page.goBack();
          await expect(page).toHaveURL(base + path + "?tab=" + nextTab);
          await page.goForward();
          await expect(page).toHaveURL(base + path + "?tab=" + c);
          // POP changes the browser URL before its loaders commit; wait for the
          // right panel, not just the address, before issuing a document reload.
          await expect(page.locator("[data-panel-loading]")).toHaveCount(0);
          await expect(nav.locator('[aria-current="page"]').first()).toHaveAttribute("href", path + "?tab=" + c);
          await page.reload({waitUntil:"networkidle"});
          await expect(
            page.getByRole("heading", { name: expected, exact: true }).first()
          ).toBeVisible();
        }
      }
      if (!baseline && !mobile) {
        await page.goto(base + "/admin?tab=members", {
          waitUntil: "networkidle",
        });
        const adminNav = page.getByRole("navigation", { name: "后台栏目" });
        await adminNav.getByRole("link", { name: /内容栏目/ }).click();
        const draft = page.getByLabel(/页面标题/);
        await draft.fill("仅保存在浏览器的临时草稿");
        await adminNav.getByRole("link", { name: /成员管理/ }).click();
        const blocker = page.getByRole("dialog", { name: "尚有未保存的草稿" });
        await expect(blocker).toBeVisible();
        await expect(
          adminNav.getByRole("link", { name: /内容栏目/ })
        ).toHaveAttribute("aria-current", "page");
        await blocker.getByRole("button", { name: "取消" }).click();
        await expect(draft).toHaveValue("仅保存在浏览器的临时草稿");
        await adminNav.getByRole("link", { name: /站点配置/ }).click();
        await expect(page).toHaveURL(base + "/admin?tab=config");
        await expect(page.locator(".cc-sync-state")).toHaveText("有未保存更改");
        await adminNav.getByRole("link", { name: /成员管理/ }).click();
        await blocker.getByRole("button", { name: "放弃草稿并离开" }).click();
        await expect(page).toHaveURL(base + "/admin?tab=members");
        await resetAdmin(false);
        try {
          await page
            .getByRole("navigation", { name: "后台栏目" })
            .getByRole("link", { name: /内容栏目/ })
            .click();
          await expect(
            page.getByRole("heading", { name: "无权访问管理后台" })
          ).toBeVisible();
          assert.equal(
            await page.getByRole("button", { name: "保存更改" }).count(),
            0
          );
        } finally {
          await resetAdmin(true);
        }
      }
      assert.deepEqual(pageErrors, []);
    } finally {
      await ctx.close();
    }
  }
  console.log(
    "panel navigation: " +
      JSON.stringify({ baseline, injectedRouteMs: 480, times })
  );
}
