import { json, type MetaFunction } from "@remix-run/node";
import { getPublicPage } from "../lib/content.server";
import { PageRoute, publicMeta } from "../public-pages/page-route";
export async function loader() {
  return json({ page: await getPublicPage("ecosystem") });
}
export const meta: MetaFunction<typeof loader> = ({ data }) =>
  publicMeta(data?.page);
export const links = () => [
  { rel: "stylesheet", href: "/page-styles/ecosystem.css" },
];
export default PageRoute;
