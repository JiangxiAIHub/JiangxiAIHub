import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  useRouteLoaderData,
  useLocation,
  isRouteErrorResponse,
  useRouteError,
} from "@remix-run/react";
import { json, redirect } from "@remix-run/node";
import { PublicNavigation, PublicFooter } from "./public-pages/Chrome";
import { publicBodyClass } from "./public-pages/metadata";
import { safeHref } from "./public-pages/safe-attributes";
import CommunityShell from "./onboarding/Shell";
import { readSession } from "./lib/session.server";
import { getPublicPage } from "./lib/content.server";
export const links = () => [
  { rel: "stylesheet", href: "/styles.css" },
  { rel: "stylesheet", href: "/public-interactions.css" },
  { rel: "stylesheet", href: "/theme.css" },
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
export const loader = async ({ request }) => {
  const pathname = new URL(request.url).pathname;
  const privateHeaders = {
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  };
  // The login and admin routes have their own server-side session checks.
  // Do not fetch public chrome (or duplicate account queries) on the control
  // plane, which must bootstrap an empty editorial database.
  if (minimalLayout(pathname))
    return json(
      { session: { user: null, profile: null }, chrome: null },
      { headers: privateHeaders }
    );
  const [sessionResult, chromeResult] = await Promise.allSettled([
    readSession(request),
    getPublicPage("chrome"),
  ]);
  if (sessionResult.status === "rejected") throw sessionResult.reason;
  const session = sessionResult.value;
  if (chromeResult.status === "rejected") {
    if (session.user?.admin === true) throw redirect("/admin");
    throw chromeResult.reason;
  }
  return json(
    { session, chrome: chromeResult.value },
    { headers: privateHeaders }
  );
};
export function Layout({ children }) {
  const { pathname } = useLocation();
  const sourceIcon = useRouteLoaderData("root")?.chrome?.nav?.favicon;
  const icon = safeHref(sourceIcon, true) ? sourceIcon : "/favicon.svg";
  return (
    <html lang="zh-CN" data-theme="jx">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <Meta />
        <Links />
        <link rel="icon" href={icon} type="image/svg+xml" />
      </head>
      <body className={publicBodyClass(pathname)}>
        {children}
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
        <header
          style={{ padding: "1.25rem", borderBottom: "1px solid #e5e7eb" }}
        >
          <a
            href="/"
            aria-label="江西 AI 圈首页"
            style={{
              fontWeight: 700,
              color: "inherit",
              textDecoration: "none",
            }}
          >
            江西 AI 圈
          </a>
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
    <main style={{ maxWidth: "48rem", padding: "5rem 1rem", margin: "auto" }}>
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
