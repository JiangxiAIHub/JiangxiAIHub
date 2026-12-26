import {
  json,
  redirect,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "@remix-run/node";
import { legacyPaths } from "../public-pages/paths";
import metadata from "../public-pages/seo/404.json";

export function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const canonical = legacyPaths[url.pathname];
  if (canonical && canonical !== "/404")
    throw redirect(canonical + url.search, 301);
  return json(null, { status: 404 });
}
export const meta: MetaFunction = () => metadata;
export const links = () => [
  { rel: "stylesheet", href: "/page-styles/404.css" },
];
export { default } from "../public-pages/content/NotFound";
