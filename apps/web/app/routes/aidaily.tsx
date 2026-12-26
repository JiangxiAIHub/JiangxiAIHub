import { json, type MetaFunction } from "@remix-run/node";
import { getPublicPage } from "../lib/content.server";
import { PageRoute, publicMeta } from "../public-pages/page-route";
export async function loader() {
  const page = await getPublicPage("aidaily", { optional: true });
  return json({ page }, { status: page ? 200 : 404 });
}
export const meta: MetaFunction<typeof loader> = ({ data }) =>
  publicMeta(data?.page);
export const links = () => [
  { rel: "stylesheet", href: "/page-styles/404.css" },
  { rel: "stylesheet", href: "/page-styles/aidaily.css" },
];
export default PageRoute;
