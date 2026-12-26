import {
  json,
  redirect,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import { getPublicPage } from "../lib/content.server";
import { ContentPage } from "../public-pages/RenderContent";
import { publicMeta } from "../public-pages/page-route";
import { legacyPaths } from "../public-pages/paths";
import NotFound from "../public-pages/content/NotFound";

export async function loader({ params, request, context }: LoaderFunctionArgs) {
  const slug = params.slug || "";
  const canonical = legacyPaths["/events/" + slug];
  if (canonical) throw redirect(canonical + new URL(request.url).search, 301);
  const page = await getPublicPage("events/" + slug, { optional: true }, context);
  return json({ page }, { status: page ? 200 : 404 });
}
export const meta: MetaFunction<typeof loader> = ({ data }) =>
  publicMeta(data?.page);
export const links = () => [
  { rel: "stylesheet", href: "/page-styles/article.css" },
  { rel: "stylesheet", href: "/page-styles/404.css" },
];
export default function EventArticle() {
  const { page } = useLoaderData<typeof loader>();
  return page ? <ContentPage page={page} /> : <NotFound />;
}
