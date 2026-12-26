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
import { json } from "@remix-run/node";
import { PublicNavigation, PublicFooter } from "./public-pages/Chrome";
import { publicBodyClass } from "./public-pages/metadata";
import { safeHref } from "./public-pages/safe-attributes";
import CommunityShell from "./onboarding/Shell";
import { readSession } from "./lib/session.server";
import { getPublicPage } from "./lib/content.server";
export const links = () => [
  { rel: "stylesheet", href: "/styles.css" },
  { rel: "stylesheet", href: "/public-interactions.css" },
];
export const loader = async ({ request }) => {
  const [session, chrome] = await Promise.all([
    readSession(request),
    getPublicPage("chrome"),
  ]);
  return json(
    { session, chrome },
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } }
  );
};
export function Layout({ children }) {
  const { pathname } = useLocation();
  const sourceIcon = useRouteLoaderData("root")?.chrome?.nav?.favicon;
  const icon = safeHref(sourceIcon, true) ? sourceIcon : "/favicon.svg";
  return (
    <html lang="zh-CN">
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
      <a href="/">返回首页</a>
    </main>
  );
}
