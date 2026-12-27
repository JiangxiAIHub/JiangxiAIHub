import assert from "node:assert/strict";
import { chromium } from "playwright";

// Replays the actual navigation and Remix client against workerd + a synthetic
// repository-backed DB. Only this explicit experiment injects DB round-trip time.
// No production account, telemetry, credential or external network is involved.
export async function measureNavigation({
  worker,
  origin,
  tripCount,
  legacy = false,
  rounds = 1,
}) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  const results = [];
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1360, height: 900 },
    });
    await ctx.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return route.abort("blockedbyclient");
      if (req.resourceType() === "image")
        return route.fulfill({ status: 204, body: "" });
      const r = await worker.dispatchFetch(req.url(), {
        method: req.method(),
        headers: req.headers(),
        redirect: "manual",
      });
      await route.fulfill({
        status: r.status,
        headers: Object.fromEntries(r.headers),
        body: Buffer.from(await r.arrayBuffer()),
      });
    });
    const page = await ctx.newPage();
    const names = [
      ["活动与共学", "/events"],
      ["同城生态", "/ecosystem"],
      ["同行名录", "/talents"],
      ["项目与共创", "/solutions"],
      ["首页", "/"],
      ["加入江西 AI 圈", "/login?returnTo=%2F%23join"],
    ];
    let measuring = false,
      dataPaths = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (measuring && u.searchParams.has("_data"))
        dataPaths.push(u.searchParams.get("_data"));
    });
    await page.addInitScript(() =>
      document.addEventListener(
        "click",
        (e) => {
          if (e.target.closest("#primaryNav a")) performance.mark("nav-click");
        },
        true
      )
    );
    for (let round = 0; round < rounds; round++) {
      await page.goto(origin + "/", { waitUntil: "networkidle" });
      await page.waitForFunction(
        () => document.querySelector(".nav-toggle")?.disabled === false
      );
      for (const [label, destination] of names) {
        const link = page
          .locator("#primaryNav")
          .getByRole("link", { name: label, exact: true });
        const previousTitle = await page.title(),
          tripsBefore = tripCount();
        measuring = true;
        dataPaths = [];
        await link.click();
        await page.waitForURL(origin + destination, { waitUntil: "commit" });
        await page.waitForFunction(
          (old) => document.title !== old,
          previousTitle,
          { polling: "raf" }
        );
        const ms = await page.evaluate(
          () =>
            performance.now() -
            performance.getEntriesByName("nav-click").at(-1).startTime
        );
        measuring = false;
        results.push({
          round,
          destination,
          ms: Math.round(ms),
          dbTrips: tripCount() - tripsBefore,
          loaderRequests: dataPaths.slice(),
        });
        if (!legacy && destination.startsWith("/login")) {
          assert.deepEqual(
            dataPaths,
            ["routes/login"],
            "standalone shell does not fetch root; server session still verified"
          );
        }
        if (!legacy)
          assert.equal(await page.locator("[data-route-progress]").count(), 0);
      }
    }
  } finally {
    await browser.close();
  }
  return results;
}

// Hold only the synthetic route loader so pending/settled states are observable
// without relying on machine speed. Exercise keyboard, mobile drawer, history,
// reduced motion, and supersession (a late old response must not win).
export async function verifyFeedback({ worker, origin, browser }) {
  for (const mobile of [false, true]) {
    const ctx = await browser.newContext({
      viewport: { width: mobile ? 390 : 1360, height: 844 },
      reducedMotion: mobile ? "reduce" : "no-preference",
    });
    let hold = null,
      release;
    try {
      await ctx.route("**/*", async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== origin) return route.abort("blockedbyclient");
        if (req.resourceType() === "image")
          return route.fulfill({ status: 204, body: "" });
        if (hold && url.searchParams.get("_data") === hold)
          await new Promise((resolve) => {
            release = resolve;
          });
        const r = await worker.dispatchFetch(req.url(), {
          method: req.method(),
          headers: req.headers(),
          redirect: "manual",
        });
        await route.fulfill({
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: Buffer.from(await r.arrayBuffer()),
        });
      });
      const page = await ctx.newPage();
      await page.goto(origin + "/", { waitUntil: "networkidle" });
      const link = (label) =>
        page
          .locator("#primaryNav")
          .getByRole("link", { name: label, exact: true });
      const activate = async (label) => {
        if (mobile) await page.locator("#navToggle").click();
        await link(label).focus();
        await page.keyboard.press("Enter");
      };
      const homeTitle = await page.title();
      hold = "routes/events";
      await activate("活动与共学");
      const bar = page.locator("[data-route-progress]");
      await bar.waitFor({ state: "visible" });
      assert.equal(
        await page
          .getByRole("status")
          .filter({ hasText: "正在打开页面" })
          .count(),
        1
      );
      if (mobile)
        assert.equal(
          await bar
            .locator("span")
            .evaluate((e) => getComputedStyle(e).animationName),
          "none"
        );
      // Wait until the synthetic data response is captured, then interrupt.
      for (let i = 0; i < 100 && !release; i++)
        await new Promise((r) => setTimeout(r, 10));
      assert.equal(typeof release, "function");
      hold = null;
      await activate("同城生态");
      await page.waitForURL(origin + "/ecosystem");
      await bar.waitFor({ state: "detached" });
      release();
      release = null;
      await page.waitForLoadState("networkidle");
      assert.equal(new URL(page.url()).pathname, "/ecosystem");
      const ecologyTitle = await page.title();
      assert.notEqual(ecologyTitle, homeTitle);
      await page.goBack();
      await page.waitForURL(origin + "/");
      await page.waitForFunction((t) => document.title === t, homeTitle);
      await page.goForward();
      await page.waitForURL(origin + "/ecosystem");
      await page.waitForFunction((t) => document.title === t, ecologyTitle);
      await bar.waitFor({ state: "detached" });
      assert.equal(
        await page.locator(".jx-route-announcement").innerText(),
        ""
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        ),
        true
      );
    } finally {
      release?.();
      await ctx.close();
    }
  }
  console.log(
    "PASS navigation: desktop keyboard + 390px reduced-motion drawer, immediate progress, cancellation, back and forward."
  );
}
