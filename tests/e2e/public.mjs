import assert from "node:assert/strict";
import { expect as baseExpect } from "playwright/test";
import { pages } from "./routes.mjs";

// Slower CI and cloud workspaces need more than the 5s default to hydrate.
const expect = baseExpect.configure({
  timeout: Number(process.env.E2E_EXPECT_TIMEOUT) || 15000,
});

const compact = (t) => t.replace(/\s+/g, "");
const normalize = (path) =>
  path
    .replace(/\/index\.html$/, "/")
    .replace(/\.html$/, "")
    .replace(/\/$/, "") || "/";
export async function publicPages(context, origin) {
  const page = await context.newPage(),
    ids = new Map(),
    targets = [],
    media = new Set();
  const warnings = [];
  page.on("pageerror", (err) => warnings.push(err.message));
  for (const [path, needle, anchors] of pages) {
    const res = await page.goto(origin + path);
    assert.equal(
      res.status(),
      path === "/404" ? 404 : 200,
      "Canonical " + path
    );
    const data = await page.evaluate(() => ({
      heading:
        document.querySelector("main h1")?.textContent ||
        document.querySelector("h1")?.textContent ||
        "",
      ids: [...document.querySelectorAll("[id]")].map((el) => el.id),
      hrefs: [...document.querySelectorAll("a[href]")].map((a) => a.href),
      media: [...document.querySelectorAll("img[src]")].map((i) => i.src),
    }));
    assert.ok(
      compact(data.heading).includes(compact(needle)),
      path +
        " should show its own content, not a generic shell: " +
        data.heading
    );
    for (const id of anchors.split(" ").filter(Boolean))
      assert.ok(data.ids.includes(id), path + " should preserve #" + id);
    ids.set(path, new Set(data.ids));
    for (const href of data.hrefs) {
      const u = new URL(href);
      if (u.origin === origin) targets.push([path, u]);
    }
    for (const src of data.media)
      if (new URL(src).origin === origin) media.add(src);
    const old = path === "/" ? "/index.html" : path + ".html";
    const alias = await context.request.get(origin + old);
    assert.equal(alias.status(), path === "/404" ? 404 : 200, "Legacy " + old);
    const body = await alias.text();
    assert.ok(
      body.includes("<h1"),
      old + " renders on server without JavaScript"
    );
    assert.ok(
      compact(body.replace(/<[^>]+>/g, "")).includes(compact(needle)),
      old + " content"
    );
  }
  const uniqueTargets = new Map();
  for (const [source, url] of targets)
    uniqueTargets.set(url.pathname + url.hash, [source, url]);
  for (const [source, url] of uniqueTargets.values()) {
    const dest = normalize(url.pathname);
    if (ids.has(dest) && url.hash)
      assert.ok(
        ids.get(dest).has(decodeURIComponent(url.hash.slice(1))),
        source + " broken fragment: " + url.pathname + url.hash
      );
    if (!ids.has(dest) && !url.pathname.startsWith("/api/"))
      assert.ok(
        (await context.request.get(url.href)).status() < 400,
        source + " broken local link: " + url.pathname
      );
  }
  for (const src of media) {
    const res = await context.request.get(src);
    assert.equal(
      res.status(),
      200,
      "Missing local asset " + new URL(src).pathname
    );
    assert.match(res.headers()["content-type"], /^image\//);
  }
  const notFound = await page.goto(origin + "/not-a-real-community-page");
  assert.equal(notFound.status(), 404);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    /不存在|未找到/
  );
  await page.goto(origin + "/");
  const wordmark = page.locator("#nav .jx-brand-lockup");
  await expect(wordmark.locator(".jx-brand-label")).toHaveText("江西 AI 圈");
  const mark = wordmark.locator("img");
  await expect(mark).toHaveAttribute("src", "/brand/community-mark.webp");
  await expect
    .poll(() => mark.evaluate((img) => img.naturalWidth))
    .toBeGreaterThan(0);
  for (const width of [320, 375, 390, 900, 1100, 1101, 1280, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1
      ),
      "Brand/navigation viewport " + width
    );
    const layout = await page.evaluate(() => {
      const rect = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const brand = rect("#nav .brand"),
        tools = rect(".jx-nav-tools");
      const links = rect("#primaryNav");
      return {
        brand: brand.right,
        tools: tools.left,
        end: tools.right,
        linksStart: links.left,
        linksEnd: links.right,
        visible: links.width > 0,
      };
    });
    assert.ok(
      layout.brand <= layout.tools + 1 && layout.end <= width + 1,
      "Header controls overlap " + width
    );
    if (width >= 1101)
      assert.ok(
        layout.visible &&
          layout.brand <= layout.linksStart + 1 &&
          layout.linksEnd <= layout.tools + 1,
        "Desktop destinations overlap " + width
      );
    if (width <= 640) {
      const columns = await page
        .locator(".hero-city-rail")
        .evaluate(
          (rail) =>
            getComputedStyle(rail).gridTemplateColumns.split(/\s+/).length
        );
      assert.equal(columns, 3, "Equal city-label columns on narrow screens");
    }
    const icon = await page.locator(".jx-appearance").boundingBox();
    assert.ok(
      icon.width >= 44 && icon.height >= 44,
      "Appearance hit target " + width
    );
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  const gallery = page.locator("#gallery"),
    photos = gallery.locator(".g-item:visible");
  await expect(photos).toHaveCount(9);
  await expect(gallery.getByRole("status")).toContainText(/9 组，共 25/);
  await gallery.getByRole("button", { name: /更多/ }).click();
  await expect(photos).toHaveCount(18);
  await gallery.getByRole("button", { name: /高校/ }).click();
  await expect(photos).toHaveCount(8);
  const first = photos.first().getByRole("button");
  await first.focus();
  await page.keyboard.press("Enter");
  const light = page.locator("#lightbox");
  await expect(light).toBeVisible();
  const original = await light.locator("img").getAttribute("src");
  await page.keyboard.press("ArrowRight");
  await expect(light.locator("img")).not.toHaveAttribute("src", original);
  await page.keyboard.press("ArrowLeft");
  await expect(light.locator("img")).toHaveAttribute("src", original);
  await page.keyboard.press("Escape");
  await expect(first).toBeFocused();
  await gallery.getByRole("button", { name: "全部", exact: true }).click();
  for (const count of [18, 25]) {
    await gallery.getByRole("button", { name: /更多/ }).click();
    await expect(photos).toHaveCount(count);
  }
  const finalPhotos = await photos
    .locator("img")
    .evaluateAll((images) => images.map((i) => i.src));
  for (const src of new Set(finalPhotos)) {
    const result = await context.request.get(src);
    assert.equal(result.status(), 200);
    assert.match(result.headers()["content-type"], /^image\//);
    media.add(src);
  }
  // The original first FAQ is open on arrival; exercise both transitions.
  const faq = page.locator("#faq details").first();
  await expect(faq).toHaveAttribute("open", "");
  await faq.locator("summary").click();
  await expect(faq).not.toHaveAttribute("open", "");
  await expect(faq).toHaveJSProperty("open", false);
  await faq.locator("summary").click();
  await expect(faq).toHaveJSProperty("open", true);
  const more = page.getByRole("button", { name: "更多", exact: true });
  await more.click();
  await expect(
    page.getByRole("link", { name: "关于社区", exact: true }).first()
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await page.goto(origin + "/events");
  await expect(page.locator(".news-item:visible")).toHaveCount(38);
  await page.getByRole("button", { name: /实战笔记/ }).click();
  await expect(page.locator(".news-item:visible")).toHaveCount(20);
  await expect(page.locator(".jx-result-count")).toHaveText("共 20 条记录");
  await page.getByRole("button", { name: /外界见闻/ }).click();
  await expect(page.locator(".news-item:visible")).toHaveCount(18);
  await page.getByRole("button", { name: /全部/ }).click();
  await expect(page.locator(".news-item:visible")).toHaveCount(38);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(origin + "/");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1
    ),
    "Mobile layout overflows"
  );
  const menu = page.getByRole("button", { name: /菜单/ });
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  const moreMobile = page.getByRole("button", { name: "更多", exact: true });
  await moreMobile.click();
  await expect(moreMobile).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("link", { name: "关于社区", exact: true }).first()
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(moreMobile).toBeFocused();
  await expect(moreMobile).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 900, height: 700 });
  await menu.click();
  const firstLink = page.locator("#primaryNav > a").first();
  await expect(firstLink).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(firstLink).toBeHidden();
  const mode = page.getByRole("combobox", { name: "外观" });
  const theme = page.locator("html");
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await mode.selectOption("system");
  await expect(page.locator(".jx-appearance-icon")).toHaveCSS(
    "animation-name",
    "none"
  );
  await mode.focus();
  await page.keyboard.press("End");
  await expect(mode).toHaveValue("dark");
  await page.keyboard.press("Home");
  await expect(mode).toHaveValue("system");
  await expect(theme).toHaveAttribute("data-appearance", "system");
  const background = () =>
    page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.background = "var(--jx-surface)";
      document.body.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    });
  await expect.poll(background).toBe("rgb(23, 33, 43)");
  await mode.selectOption("light");
  await expect.poll(background).toBe("rgb(255, 255, 255)");
  await mode.selectOption("dark");
  await page.reload();
  // Server output, not a client-only local storage effect.
  const darkSSR = await context.request.get(origin + "/login");
  assert.match(await darkSSR.text(), /<html[^>]+data-appearance="dark"/);
  await expect(theme).toHaveAttribute("data-appearance", "dark");
  await expect.poll(background).toBe("rgb(23, 33, 43)");
  await page.goto(origin + "/login");
  await expect(mode).toHaveValue("dark");
  await mode.selectOption("system");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(background).toBe("rgb(255, 255, 255)");
  assert.deepEqual(warnings, [], "No page runtime errors");
  await page.close();

  // Touch-native public navigation (isolated context, same local origin).
  const touch = await context.browser().newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  try {
    await touch.route("**/*", (r) =>
      new URL(r.request().url()).origin === origin
        ? r.continue()
        : r.abort("blockedbyclient")
    );
    const phone = await touch.newPage();
    await phone.goto(origin + "/");
    const toggle = phone.getByRole("button", { name: "菜单" });
    await toggle.tap();
    await expect(phone.locator("#primaryNav")).toBeVisible();
    await expect(phone.locator("#primaryNav")).toHaveCSS(
      "animation-name",
      "none"
    );
    const more = phone.getByRole("button", { name: "更多", exact: true });
    await more.tap();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await phone
      .getByRole("link", { name: "关于社区", exact: true })
      .first()
      .tap();
    await expect(phone).toHaveURL(origin + "/about");
    await expect(phone.locator("#primaryNav")).toBeHidden();
  } finally {
    await touch.close();
  }
  console.log(
    "PASS public: " +
      pages.length +
      " canonical + " +
      pages.length +
      " legacy routes, 404, " +
      uniqueTargets.size +
      " internal link/fragment targets, " +
      media.size +
      " local images, gallery, keyboard, FAQ, event filters, mobile menu"
  );
}
