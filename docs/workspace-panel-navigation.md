# Workspace tab transitions

On `/admin` and `/workspace` a real Remix link still owns the URL, history,
authorization and server data. On the first render after the router accepts a
new destination, the persistent sidebar selects it and the right panel shows
its title and a static, screen-reader-announced loading state. Previous
actions and data are hidden until the destination is confirmed. A blocked
draft navigation does not change the selection. Direct links, reload,
back/forward, modified clicks and links with JavaScript disabled retain their
normal behavior. While browsing the workspaces, changing tabs does not show
the public site's page-wide progress bar.

There is no new private cache, prefetch, database migration or role grant.
The standalone admin **root shell** contains only theme preference, so client
navigation to it no longer requests a redundant root loader. The child route
still checks the session and role on each navigation. The member root retains
its existing session checks. Logout, revocation and account changes are not
optimized away. CMS editor siblings preserve the mounted, owner-keyed draft;
reads are pinned to the rendering account, cancelled on unmount and private
mutations still require the existing owner, origin and revision guards.

## Verification

Build the UI and run `node tests/e2e/run.mjs panels` with Playwright Chromium
(or `CHROMIUM_PATH=/path/to/chromium`). It starts the real SSR/API app with a
temporary SQLite database and synthetic verified identities, not production.
The same suite runs as part of `npm run test:e2e:browser`. It holds the route
response while checking keyboard/touch selection, visible panel, absence of
the previous panel's controls, a persistent sidebar and absence of global
progress. It exercises interrupted quick switches, history/deep links, dirty
draft cancel/continue, account mismatch and role withdrawal.

Indicative paired replay: Chromium 143, one cold page per shell/device,
480 ms injected **only** into the actual route-loader request. Times below
are click to first animation frame observing the selected sidebar link;
the same frame contained the inline placeholder in the new version.
Before = main `5ebe656` build with this harness in baseline mode.

| Route | Device | Before | After | After: URL committed, placeholder gone |
| --- | --- | ---: | ---: | ---: |
| Admin | Desktop, keyboard | 511 ms | 27 ms | 510 ms |
| Admin | Mobile, touch | 510 ms | 51 ms | 578 ms |
| Member | Desktop, keyboard | 545 ms | 35 ms | 541 ms |
| Member | Mobile, touch | 555 ms | 35 ms | 523 ms |

These are four individual **local** observations, not production latency,
a throughput benchmark or a p95. The goal is to stop making the selection
wait for private data, not to claim that the database got faster.
