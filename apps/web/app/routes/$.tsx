import {
  json,
  redirect,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import { legacyPaths } from "../public-pages/paths";
import { getPublicPage } from "../lib/content.server";
import { ContentPage } from "../public-pages/RenderContent";
import { publicMeta } from "../public-pages/page-route";
import NotFound from "../public-pages/content/NotFound";
export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const url = new URL(request.url),
    canonical = legacyPaths[url.pathname];
  if (canonical && canonical !== "/404")
    throw redirect(canonical + url.search, 301);
  const slug = params["*"]?.replace(/\/$/, "") || "";
  if (
    !slug ||
    /^(?:chrome|home|admin|api|login|404|workspace|profile)(?:\/|$)/.test(slug) ||
    !/^[a-z0-9][a-z0-9-]{0,127}(?:\/[a-z0-9][a-z0-9-]{0,127})?$/.test(slug)
  )
    return json({ page: null }, { status: 404 });
  const page = await getPublicPage(slug, { optional: true }, context);
  return json({ page }, { status: page ? 200 : 404 });
}
export const meta: MetaFunction<typeof loader> = ({ data }) =>
  publicMeta(data?.page);
export const links = () => [
  { rel: "stylesheet", href: "/page-styles/404.css" },
];
export default function DynamicPage() {
  const { page } = useLoaderData<typeof loader>();
  return page ? <ContentPage page={page} /> : <NotFound />;
}
