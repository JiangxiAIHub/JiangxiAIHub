import {
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  useRouteLoaderData,
  useLocation,
  useNavigation,
  useMatches,
  isRouteErrorResponse,
  useRouteError,
} from "@remix-run/react";
import { json, redirect } from "@remix-run/node";
import { PublicNavigation, PublicFooter } from "./public-pages/Chrome";
import { publicBodyClass } from "./public-pages/metadata";
import { safeHref } from "./public-pages/safe-attributes";
import CommunityShell from "./onboarding/Shell";
import { BrandIdentity } from "./components/BrandIdentity";
import {
  AppearanceProvider,
  AppearanceSelect,
  readAppearance,
  useAppearance,
} from "./components/Appearance";
import { readSession } from "./lib/session.server";
import { requestedPanel } from "./components/panel-navigation.mjs";
import { getPublicPage } from "./lib/content.server";
export const links = () => [
  { rel: "stylesheet", href: "/styles.css" },
  { rel: "stylesheet", href: "/public-interactions.css" },
  { rel: "stylesheet", href: "/theme.css" },
  { rel: "stylesheet", href: "/color-mode.css" },
  { rel: "stylesheet", href: "/site-rhythm.css" },
  { rel: "stylesheet", href: "/public-motion.css" },
  { rel: "stylesheet", href: "/community-atlas.css" },
];
const isControlPath = (path) => path === "/admin" || path.startsWith("/admin/");
const minimalLayout = (path) => isControlPath(path) || path === "/login";
// Remix normally reuses parent loaders across sibling routes. Crossing the
// standalone login/admin boundary must exchange that minimal root data for
// the real public membership and chrome, even on client-side navigation.
export function shouldRevalidate({
  currentUrl,
  nextUrl,
  defaultShouldRevalidate,
}) {
  return (
    minimalLayout(currentUrl.pathname) !== minimalLayout(nextUrl.pathname) ||
    defaultShouldRevalidate
  );
}
const minimalRoot = appearance => ({
  session: { user: null, profile: null }, chrome: null, appearance,
});
// These standalone shells contain only the visitor's theme preference. Skip
// the redundant root fetch on client transitions; the corresponding child
// loaders still check the real session/role on every request. Direct entry,
// logout and public routes retain server loading and private/no-store headers.
export async function clientLoader({ request, serverLoader }) {
  const { pathname } = new URL(request.url);
  if (pathname === "/login" || pathname === "/admin")
    return minimalRoot(readAppearance(document.cookie));
  return serverLoader();
}
export const loader = async ({ request, context }) => {
  const pathname = new URL(request.url).pathname;
  const appearance = readAppearance(request.headers.get("cookie"));
  const privateHeaders = {
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  };
  // The login and admin routes have their own server-side session checks.
  // Do not fetch public chrome (or duplicate account queries) on the control
  // plane, which must bootstrap an empty editorial database.
  if (minimalLayout(pathname))
    return json(
      minimalRoot(appearance),
      { headers: privateHeaders }
    );
  const [sessionResult, chromeResult] = await Promise.allSettled([
    readSession(request, context),
    getPublicPage("chrome", {}, context),
  ]);
  if (sessionResult.status === "rejected") throw sessionResult.reason;
  const session = sessionResult.value;
  if (chromeResult.status === "rejected") {
    if (session.user?.admin === true) throw redirect("/admin");
    throw chromeResult.reason;
  }
  return json(
    { session, chrome: chromeResult.value, appearance },
    { headers: privateHeaders }
  );
};
function RouteFeedback() {
  const navigation = useNavigation();
  const location = useLocation();
  const route = useMatches().at(-1);
  // Same-workspace links announce progress inside the right-hand panel only.
  const busy = navigation.state === "loading" && Boolean(navigation.location) &&
    !requestedPanel(location, navigation, route?.handle?.panelTabs);
  return <>
    {busy && <div data-route-progress="" aria-hidden="true"><span /></div>}
    <span className="jx-route-announcement" role="status" aria-live="polite" aria-atomic="true">
      {busy ? "正在打开页面…" : ""}
    </span>
  </>;
}
export function Layout({ children }) {
  const { pathname } = useLocation();
  const rootData = useRouteLoaderData("root");
  const appearanceState = useAppearance(rootData?.appearance);
  const sourceIcon = rootData?.chrome?.nav?.favicon;
  // The existing default CMS setting points to the legacy SVG. Use the new
  // community mark without mutating that DB setting; keep explicit custom
  // editorial icons and both legacy asset URLs available.
  const defaultIcon = !safeHref(sourceIcon, true) || sourceIcon === "/favicon.svg";
  return (
    <html
      lang="zh-CN"
      data-theme="jx"
      data-appearance={appearanceState.appearance}
    >
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <Meta />
        <Links />
        {defaultIcon ? (
          <>
            <link rel="icon" href="/favicon.ico?v=community-mark-1" type="image/x-icon" sizes="16x16 32x32 48x48" />
            <link rel="apple-touch-icon" href="/brand/community-touch.png?v=community-mark-1" sizes="180x180" />
          </>
        ) : <link rel="icon" href={sourceIcon} />}
      </head>
      <body className={publicBodyClass(pathname)}>
        <RouteFeedback />
        <AppearanceProvider value={appearanceState}>
          {children}
        </AppearanceProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}
export default function App() {
  const { session, chrome } = useLoaderData();
  const { pathname } = useLocation();
  if (isControlPath(pathname)) return <Outlet />;
  if (pathname === "/login" || !chrome)
    return (
      <>
        <header className="jx-signin-masthead">
          <Link to="/" aria-label="江西 AI 圈首页">
            <BrandIdentity />
          </Link>
          <div className="jx-signin-controls">
            <AppearanceSelect />
            <Link to="/">
              返回首页 <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </header>
        <Outlet />
      </>
    );
  return (
    <>
      <PublicNavigation
        data={chrome}
        account={<CommunityShell session={session} />}
      />
      <Outlet />
      <PublicFooter data={chrome} />
    </>
  );
}
export function ErrorBoundary() {
  const error = useRouteError();
  const status = isRouteErrorResponse(error) ? error.status : 500;
  return (
    <main className="jx-service-message">
      <h1>{status === 404 ? "找不到这个页面" : "暂时无法加载页面"}</h1>
      <p>
        {status === 503
          ? "社区服务暂时不可用，已有资料不会丢失。"
          : "请刷新重试，或者返回社区首页。"}
      </p>
      <p>
        <a href="/">返回首页</a>
      </p>
      {status === 503 && (
        <p>
          <a href="/login">登录社区账号</a>
        </p>
      )}
    </main>
  );
}
