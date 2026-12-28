import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createApp } from "../../apps/api/src/app.mjs";
import { openDatabase } from "../../apps/api/src/db.mjs";
import { serve } from "../../apps/api/src/http.mjs";
import { fixtureEnv, provider } from "./provider.mjs";
import { setRoleByEmail } from "../../apps/api/src/auth/roles.mjs";
import { communityDesign } from "./community-design.mjs";
import { publicPages } from "./public.mjs";
import { membership } from "./member.mjs";
import { httpAcceptance } from "./http.mjs";
import { seedFixtureContent, contentHTTP } from "./content.mjs";
import {
  adminEmail,
  adminBootstrap,
  adminHTTP,
  adminBrowser,
} from "./admin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
if (!existsSync(path.join(root, "apps/web/build/server/index.js")))
  throw new Error("Build the Remix app first: npm run build");
const temp = await mkdtemp(path.join(tmpdir(), "jiangxi-e2e-"));
async function availablePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
const now = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let db, api, web, browser;
try {
  const webPort = await availablePort(),
    apiPort = await availablePort();
  if (webPort === apiPort)
    throw new Error("Local ephemeral port collision; retry once");
  const base = "http://127.0.0.1:" + webPort,
    apiOrigin = "http://127.0.0.1:" + apiPort;
  // Deliberately do NOT inherit API/database/provider credentials from the shell.
  const env = {
    ...fixtureEnv,
    D1V_MEDIA_MAP: path.join(temp, "invalid-fixture-media-map.json"),
    NODE_ENV: "test",
    PUBLIC_ORIGIN: base,
    API_ORIGIN: apiOrigin,
    API_HOST: "127.0.0.1",
    API_PORT: String(apiPort),
    DATABASE_PATH: path.join(temp, "test.sqlite"),
  };
  await writeFile(
    env.D1V_MEDIA_MAP,
    JSON.stringify({ version: 1, assets: [] }),
    { mode: 0o600 }
  );
  const mock = await provider();
  db = await openDatabase(env);
  let handle = await createApp({ db, env, fetchImpl: mock.fetchImpl });
  // Operator appointment in the database (what scripts/admin-role.mjs does).
  await setRoleByEmail(db, adminEmail, "admin", { provision: true });
  const resetAdmin = async (value) => {
    // Simulates the operator removing/restoring the role directly in the DB.
    await db
      .prepare("UPDATE auth_users SET role=? WHERE email=?")
      .run(value ? "admin" : "member", adminEmail);
  };
  api = serve({ handle: (request) => handle(request), env });
  api.listen(apiPort, "127.0.0.1");
  if (!api.listening) await once(api, "listening");
  web = spawn(process.execPath, ["server.mjs"], {
    cwd: path.join(root, "apps/web"),
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      PORT: String(webPort),
      HOST: "127.0.0.1",
      API_ORIGIN: apiOrigin,
      PUBLIC_ORIGIN: base,
      NODE_ENV: "production",
    },
  });
  let log = "";
  for (const stream of [web.stdout, web.stderr])
    stream.on("data", (d) => {
      log = (log + String(d)).slice(-3000);
    });
  let ready = false;
  for (let i = 0; i < 160; i++) {
    if (web.exitCode !== null)
      throw new Error("Web stopped before ready: " + log);
    try {
      const r = await fetch(base + "/api/auth/options");
      if (r.ok) {
        let o = await r.json();
        if (o.d1v && o.email) {
          ready = true;
          break;
        }
      }
    } catch {}
    await now(100);
  }
  if (!ready)
    throw new Error("Timed out waiting for public web/API entry: " + log);
  // Real SSR must fail closed on a completely empty DB, before any seed.
  const emptyHome = await fetch(base + "/");
  assert.equal(
    emptyHome.status,
    503,
    "Real frontend cannot serve baked public page when database is empty"
  );
  assert.ok(!(await emptyHome.text()).includes("江西 AI 圈实践观察"));
  // Default is the HTTP/API acceptance only; browser suites are opt-in.
  const selection = process.argv[2] || "http";
  const bootstrap =
    selection === "all" || selection === "http" || selection === "admin"
      ? await adminBootstrap(base, mock)
      : null;
  const fixture = await seedFixtureContent(db, root, env, {
    alreadyBootstrapped: !!bootstrap,
  });
  if (!["all", "http", "public", "membership", "admin", "appearance", "workspace", "profile", "panels"].includes(selection))
    throw new Error("Expected http, public, membership, admin, appearance, workspace, profile, panels or all");
  if (selection === "all" || selection === "http" || selection === "admin") {
    await httpAcceptance(base, mock);
    await contentHTTP(base, db, fixture, root);
    await adminHTTP(base, mock, bootstrap, resetAdmin);
  }
  if (selection !== "http") {
    const chromiumPath = process.env.CHROMIUM_PATH || undefined;
    browser = await chromium.launch({
      executablePath: chromiumPath,
      headless: true,
      args: [
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      ],
    });
    // Only the loopback web origin is reachable from browser pages. The D1V start URL is
    // fulfilled by a more-specific local route before any IdP redirect occurs.
    const guard = async (ctx) =>
      ctx.route("**/*", (r) => {
        const u = new URL(r.request().url());
        return u.origin === base ? r.continue() : r.abort("blockedbyclient");
      });
    const context = await browser.newContext({
      colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
    });
    await guard(context);

    if (selection === "panels") {
      const { verifyPanelNavigation } = await import("./panel-navigation.mjs");
      await verifyPanelNavigation(browser, base, mock, guard, resetAdmin);
    }
    if (selection === "all" || selection === "appearance") await communityDesign(browser, base, guard);
    if (["public","all"].includes(selection))
      await publicPages(context, base);
    if (["membership","all"].includes(selection))
      await membership(browser, context, base, mock, guard);
    if (selection === "all" || selection === "admin")
      await adminBrowser(browser, base, mock, guard);
    if (["all", "workspace", "profile"].includes(selection)) {
      // Exercise the operator's explicit migration only on the disposable fixture.
      // Neither the application nor the Worker is allowed to run DDL for this feature.
      const migration = path.join(root, "scripts/member-submissions-migrate.mjs");
      for (const action of ["--apply", "--apply", "--check"])
        execFileSync(process.execPath, [migration, action], {
          env: { PATH: process.env.PATH, DATABASE_PATH: env.DATABASE_PATH },
          stdio: "pipe",
        });
    }
    if (["all", "workspace"].includes(selection)) {
      await setRoleByEmail(db, "workspace-moderator@example.test", "admin", { provision: true });
      const { memberWorkspace } = await import("./member-workspace-browser.mjs");
      await memberWorkspace(browser, base, mock, guard, db);
    }
    if (["all", "profile"].includes(selection)) {
      await setRoleByEmail(db, "profile-moderator@example.test", "admin", { provision: true });
      const { memberProfileBrowser } = await import("./member-profile-browser.mjs");
      await memberProfileBrowser(browser, base, mock, guard);
    }
  }
  console.log(
    "PASS: temporary local database, no production provider requests"
  );
} finally {
  await browser?.close();
  if (web && web.exitCode === null) {
    const stopped = once(web, "exit");
    web.kill("SIGTERM");
    await stopped;
  }
  if (api) {
    api.closeAllConnections();
    await new Promise((resolve) => api.close(resolve));
  }
  if (db) await db.close();
  await rm(temp, { recursive: true, force: true });
}
