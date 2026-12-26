import { json, type LoaderFunctionArgs, type MetaFunction } from "@remix-run/node";
import { getPublicPage } from "../lib/content.server";
import { PageRoute, publicMeta } from "../public-pages/page-route";
export async function loader({ context }: LoaderFunctionArgs) {
  return json({ page: await getPublicPage("home", {}, context) });
}
export const meta: MetaFunction<typeof loader> = ({ data }) =>
  publicMeta(data?.page);
export default PageRoute;
