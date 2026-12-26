import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "jiangxiai-hub",
    entrypoint: "./entry.mjs",
    compatibilityDate: "2026-12-26",
    compatibilityFlags: ["nodejs_compat"],
    domains: ["jiangxiai.d1v.ai"],
    workersDev: false,
    previewUrls: false,
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/api/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      PUBLIC_ORIGIN: bindings.text("https://jiangxiai.d1v.ai"),
      MEDIA_DELIVERY: bindings.text("proxy"),
      REQUIRE_D1V_STORAGE: bindings.text("1"),
      D1V_OAUTH_ISSUER: bindings.text("https://api.d1v.ai"),
      DATABASE_URL: bindings.secret(),
      AUTH_SECRET: bindings.secret(),
      D1V_OAUTH_CLIENT_ID: bindings.secret(),
      D1V_OAUTH_CLIENT_SECRET: bindings.secret(),
      RESEND_API_KEY: bindings.secret(),
      RESEND_FROM_EMAIL: bindings.secret(),
      // Optional verified editorial import map and parts are set on the Worker
      // outside source/build configuration (never committed).
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, invocationLogs: false, headSamplingRate: 0.05 },
      traces: { enabled: true, headSamplingRate: 0.05 },
      issues: { enabled: true },
    },
  },
});
