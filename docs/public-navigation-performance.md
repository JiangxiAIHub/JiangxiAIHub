# Header navigation: latency and privacy checks

**Scope:** the five community links and “加入江西 AI 圈” (including its original return URL). No schema, session, editorial or DNS migration is needed.

## What was on the critical path

The Cloudflare Worker correctly makes a fresh Neon pool and API service per request. Previously each service lost its editorial cache; even a single content loader read the revision, opened a transaction, took the editorial writer lock, reread the revision, read four tables, and committed. Root chrome and route content could also repeat this work on a document request. Simply setting a long public HTML cache would be incorrect: the chrome is combined with a signed-in user's account information.

A single read-only statement now returns the current revision and, **only on a mismatch**, the ordered public editorial rows. One SQL statement has one consistent view of committed data on both PostgreSQL and SQLite. Admin writes still atomically change the data and revision. A Worker binding gets at most one validated, derived editorial snapshot; pools and in-flight work are never shared across requests. Concurrent loaders in one request use the same read. No TTL: every new request checks the live revision, including after an edit or withdrawal. A new isolate starts cold. Database failure or an absent revision fails closed. No session, cookie, member profile, privately visible field, or whole response is put into that slot. Existing no-store/Vary and immutable media behavior is unchanged.

The join link still calls the **server** login loader to check the session, redirect or read provider availability. The client can supply the empty standalone root shell and local appearance preference without another fetch. Direct entry, returning to public pages, mutations/revalidation and server access control remain intact. A fixed three-pixel pending bar and a polite status message are driven by Remix loading state, including from keyboard and mobile. The bar is static under reduced motion and goes away on completion, error or interruption. It does not guess percent complete.

## Paired experiment

Base: `32575549` (#9). Same three anonymous rounds in Chromium, same Node 24/workerd Worker fixture, database seed and five navigation labels, followed by the original login CTA. Measured inside the page from the link click until URL commit **and** the destination document title, not until all images paint. A fixed 40 ms is injected per test database operation other than open/close. Images are skipped and nonfixture origins blocked in both arms; no production data, accounts or load tests. Three samples per destination are illustrative, not field p95s.

| Link | Base median (ms) | New median (ms) | Fixture DB operations per click |
|---|---:|---:|---:|
| 活动与共学 | 576 | 168 | 8 → 1 |
| 同城生态 | 519 | 113 | 8 → 1 |
| 同行名录 | 520 | 117 | 8 → 1 |
| 项目与共创 | 464 | 94 | 8 → 1 |
| 首页 | 513 | 117 | 8 → 1 |
| 加入江西 AI 圈 | 72 | 70 | 0 → 0; Remix data fetches 2 → 1 |

Across the **15 content transitions**, median 516 → 117 ms. The login timing difference is noise; the verifiable change is that it sends one less data request. The fixture's SQLite lock is local/no-op; the old production Postgres lock was another query. Absolute production latency depends on edge/DB region, connection setup, network and cache temperature. Before the change, a single real anonymous desktop pass observed roughly 2.98–3.08 s to URL commit on the five content links and ~0.22 s on login; those numbers include automation overhead and are **not** directly comparable to this benchmark.

## Reproduce

1. Install the pinned root and Cloudflare dependencies, install Playwright Chromium, and run `npm run build:cloudflare`.
2. Run `NAV_BENCH=1 CLOUDFLARE_BROWSER=1 npm run test:cloudflare`. Set `CHROMIUM_PATH` if using an existing local Chromium. The report includes all raw click times, loader names and DB operation counts.
3. To compare the base, check out the base in a separate worktree, copy only this PR's benchmark harness (`tests/e2e/cloudflare.mjs` and `tests/e2e/nav-performance.mjs`), build the untouched application and run `NAV_BASELINE=1 NAV_BENCH=1 npm run test:cloudflare` there. Do not enable the candidate-only progress assertions on the base.
4. Run `npm test` and `npm run test:e2e:browser` for the ordinary privacy, membership, data and navigation suites. The dedicated snapshot regression covers a cold read, no payload on a matching revision, reread after an admin edit, missing revision, and unavailable DB. Use a disposable PostgreSQL test adapter via `NAV_TEST_DB_ADAPTER` to exercise the same cases in the PostgreSQL dialect. Do not point tests at production.
