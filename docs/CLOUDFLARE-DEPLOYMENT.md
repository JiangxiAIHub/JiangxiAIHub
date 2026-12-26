# Cloudflare Workers deployment

## Scope and architecture

The separate Cloudflare target is the dedicated Worker **jiangxiai-hub** on
**https://jiangxiai.d1v.ai**. This is not a change to the existing D1V/Vercel
origin or its database. The user-approved existing managed Neon database,
public D1V Storage mappings and account roles stay the source of truth.
No schema changes, content seed, community upgrade, admin appointment, data
copy or deletion runs automatically on a Worker build, activation or request.

- Static browser output is served by Workers Static Assets (asset-first;
  `/api/*` Worker-first). Non-assets use the Remix SSR server bundle, not an SPA
  fallback. The original stylesheet, 49 original media files, the new brand
  mark, sitemap and legacy Remix URL redirects are preserved.
- API and Remix loaders use an in-process fetch boundary with explicit
  server-only request context. The normal Node proxy and Vercel adapter still
  use their original paths.
- A fresh Neon WebSocket Pool lives only during one incoming request. The
  original parameterized SQL, transaction locks, session and CSRF checks
  remain in the shared API. It is always closed before the request ends.
  No persistent connection, SQLite filesystem fallback, global request handler,
  or credentials in browser assets. The health endpoint checks actual DB
  connectivity; a working health check alone does not prove the content schema
  or identity providers are ready.

## Reproducible build and local checks

Use Node.js 24 and the two committed lockfiles. The isolated `cloudflare/`
tooling package pins the official `cf` CLI and Vite plugin; the Remix/Vite 6
workspace keeps its original lockfile. From repo root:

```sh
npm ci
npm ci --prefix cloudflare
npm run build:cloudflare
npx --no-install playwright install --with-deps chromium
CLOUDFLARE_BROWSER=1 npm run test:cloudflare
npm test
python3 tests/e2e/source-coverage.py
node tests/e2e/vercel-adapter.mjs
npm run test:e2e
```

The `cf` production configuration is `cloudflare/cloudflare.config.ts`.
Build Output is `cloudflare/.cloudflare/output/v1/` and contains server
`workers/default/bundle/index.js`, external source map, static
`workers/default/assets/` and `worker.config.json`. The additional
`cloudflare/generated/direct-upload-manifest.json` and
`direct-upload-index.json` provide API-format asset hashes, full source
SHA-256 hashes, MIME types, sizes and checksummed module identity. Build
outputs, test fixtures' generated bundles and runtime secrets are not tracked.

The workerd/Miniflare acceptance first executes the exact production bundle
without secrets and verifies closed failure plus static routing. It separately
bundles a test-only fixture entry with real Worker SSR and API code, temporary
SQLite behind a local test service, and synthetic email/OIDC/media providers.
It exercises legacy URL behavior, media proxy and 304, body limits, Secure
HttpOnly sessions, gate-disabled email login, role authorization, chunked
explicit seed import preview, and cold/parallel request lifecycle; it verifies
no automatic DDL. An opt-in Chromium run (required in GitHub CI) verifies
actual hydration and interactive theme/navigation on both the legacy and
community content snapshots in light and dark mode. The login route obtains
provider availability on the server; an unverified OAuth callback never
renders an enabled D1V link, even before client JavaScript runs. It never
connects to Neon or D1V. Actual managed Neon
connectivity and production CPU/time limits require authorized live smoke
verification. The existing full browser suite remains available via
`npm run test:e2e:browser`.

## Runtime bindings: never build-time secrets

| Binding | Purpose |
|---|---|
| `PUBLIC_ORIGIN` | Exactly `https://jiangxiai.d1v.ai` |
| `MEDIA_DELIVERY` | `proxy` (verified existing D1V storage URLs) |
| `REQUIRE_D1V_STORAGE` | `1` to require the existing complete media mappings |
| `D1V_OAUTH_ISSUER` | `https://api.d1v.ai` |
| `DATABASE_URL` | Encrypted, approved existing Neon URL; PostgreSQL only |
| `AUTH_SECRET` | Encrypted, original dedicated application secret |
| `D1V_OAUTH_CLIENT_ID`, `D1V_OAUTH_CLIENT_SECRET` | Encrypted, approved existing D1V OAuth client |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Encrypted, approved email-code provider settings |
| `D1V_OAUTH_CALLBACK_VERIFIED` | Optional runtime binding; only set to `1` after confirming that the provider accepted the **additional** exact URL `https://jiangxiai.d1v.ai/api/auth/d1v/callback`. Until then, D1V sign-in is disabled and email remains available. Do not overwrite existing callback origins. |

The admin role is a verified account's database role, not an environment email
allowlist. Normal public media and admin verification use already recorded
public D1V object IDs and anonymous verified reads; do not copy broader storage
API keys to this Worker.

A separately authorized **explicit built-in admin import** in D1V mode can
read the complete verified map via server-only `EDITORIAL_MEDIA_MAP_JSON`,
or `EDITORIAL_MEDIA_MAP_JSON_PART_COUNT` (1–32) and the exact consecutive
`EDITORIAL_MEDIA_MAP_JSON_PART_1` through `_PART_N` secret bindings. Use
nonempty UTF-8 pieces of at most 4096 bytes each, total at most 131072 bytes;
do not combine the direct value and pieces. Missing/incomplete/invalid input
makes only the explicit import fail closed. Already seeded public pages use
the recorded database mapping and do not require this additional binding.
Do not reconstruct a map from truncated output or upload a partial object set.
No map or credentials in Git, browser output, build logs or a deploy artifact.

## Deployment and rollback

1. Confirm the dedicated existing Worker name, Cloudflare account and d1v.ai
   zone; the authorized custom domain only. Check that the six runtime secrets
   are already present/encrypted and the four plain values match the table.
   Leave the OAuth gate absent until its provider callback is confirmed.
2. Use the verified prebuilt output. The official CLI can prepare a
   no-network validation:
   `cd cloudflare && npx --no-install cf deploy --prebuilt --dry-run`.
   A version may be uploaded without applying DNS/routes; the deploy authority
   should verify the resulting version and use the approved custom domain
   only. The config disables `workers.dev` and preview URLs intentionally.
3. With the scoped Cloudflare deploy token and confirmed account ID, run
   `npm run deploy:cloudflare` from root. This uses prebuilt output
   and `--no-provision`; no automatic resource creation.
   Do not pass `--force`, override an unexpected traffic split, or supply new
   runtime secrets from CI. Never enable a second automatic deploy integration
   at the same time.
4. If using the [direct upload API](https://developers.cloudflare.com/workers/static-assets/direct-upload/),
   create the upload session from the generated manifest and upload exactly
   the requested hash buckets with the short-lived upload token and correct
   MIME types. Attach the completion JWT to the Worker version with
   `main_module="index.js"`, compatibility date and flags from the generated
   config, `ASSETS` assets binding, `assets.config` equivalent to
   `html_handling="none",not_found_handling="none",run_worker_first=["/api/*"]`,
   and the same four runtime plain bindings. Use
   `keep_bindings:["secret_text"]` (or supported inherited bindings for
   version upload) to preserve existing encrypted secrets; never resend
   secret values in the artifact. Upload the separate `assets/_headers`
   control file as a module/part named `_headers`, MIME `text/plain`;
   it is intentionally omitted from the public asset manifest. The source map
   may be uploaded as `application/source-map`, never as a public asset.
5. After verification, connect only `jiangxiai.d1v.ai`, confirm custom-domain
   TLS and compare `/api/health`, `/`, `/events`, `/login`,
   a known media URL and legacy `.html` alias. Check anonymous `/api/admin/session`
   returns an authorization error, private responses have `no-store`, and
   `/api/auth/options` reports only genuinely configured providers. Do not
   send real OTP messages or modify live membership or editorial data for
   this deployment smoke without additional authorization.
6. Monitor actual errors, CPU and latency in Cloudflare. Free plan CPU limits
   are not reproduced by local workerd wall time; heavy SSR/admin and media
   responses must be verified within the plan. Logs/traces are sampled with
   query redaction and invocation logs disabled; usage beyond included limits
   may be billed on paid plans. If production fails, roll back to the prior
   known-good **Worker** version or remove the new custom domain; do not touch
   the existing Vercel/D1V host, shared database or Storage.

## CI/CD activation (off unless explicitly enabled)

The repository's `Cloudflare Worker` GitHub workflow verifies PRs and main
with no cloud credentials. Its deployment job runs only on main after the
same build and tests pass, and only if the repository variable
`CLOUDFLARE_DEPLOY_ENABLED=true` is explicitly set. For this option, configure
the `cloudflare-production` GitHub Environment, scoped
`CLOUDFLARE_API_TOKEN` secret for the dedicated Worker and allowed zone,
and `CLOUDFLARE_ACCOUNT_ID` environment variable. Do not put application
runtime secrets in GitHub. Only enable after the initial Worker, domain and
runtime binding verification; use protected main/environment rules.
Store any future verified OAuth gate and optional map chunks as runtime
secrets, not out-of-band plain vars that a code deploy might overwrite.

Alternatively, use [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
with the approved GitHub repository connection, branch `main` only (preview
builds off), repository root build command
`npm ci && npm ci --prefix cloudflare && npm run build:cloudflare && npm run test:cloudflare && npm test`,
and deploy command `npm run deploy:cloudflare`. Its authorized build token
is separate from runtime secrets. Do not enable the GitHub deploy job as well.
Repository authorization/token provisioning is a separate operator action;
adding this file is not evidence that automated deployment is connected.

References:
[Cloudflare programmatic config](https://developers.cloudflare.com/cf/projects/cloudflare-config/),
[Static Assets](https://developers.cloudflare.com/workers/static-assets/),
[direct upload and config](https://developers.cloudflare.com/workers/configuration/multipart-upload-metadata/),
[Neon request-scoped connections](https://neon.com/docs/serverless/serverless-driver).
