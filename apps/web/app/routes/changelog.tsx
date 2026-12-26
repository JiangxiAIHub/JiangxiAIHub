import { json, type MetaFunction } from "@remix-run/node";
import { getPublicPage } from "../lib/content.server";
import { PageRoute, publicMeta } from "../public-pages/page-route";
export async function loader() {
  return json({ page: await getPublicPage("changelog") });
}
export const meta: MetaFunction<typeof loader> = ({ data }) =>
  publicMeta(data?.page);
export default PageRoute;
