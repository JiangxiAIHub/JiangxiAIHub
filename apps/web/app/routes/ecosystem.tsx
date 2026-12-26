import { json, type LoaderFunctionArgs, type MetaFunction } from "@remix-run/node";
import { getPublicPage } from "../lib/content.server";
import { PageRoute, publicMeta } from "../public-pages/page-route";
export async function loader({ context }: LoaderFunctionArgs) {
  const page = await getPublicPage("ecosystem", { optional: true }, context);
  return json({ page }, { status: page ? 200 : 404 });
}
export const meta: MetaFunction<typeof loader> = ({ data }) =>
  publicMeta(data?.page);
export const links = () => [
  { rel: "stylesheet", href: "/page-styles/404.css" },
  { rel: "stylesheet", href: "/page-styles/ecosystem.css" },
];
export default PageRoute;
