import { getPublicPage } from "../lib/content.server";
import { safeHref } from "../public-pages/safe-attributes";

const catalog = {
  events: ["events", "/events", ["news-record", "member-event"]],
  cities: ["home", "/ecosystem", ["city-circle"]],
  people: ["talents", "/talents", ["public-member"]],
  projects: ["solutions", "/solutions", ["solution", "member-collaboration"]],
  resources: ["aidaily", "/aidaily", ["news-source"]],
};
function textOf(node) {
  if (typeof node === "string") return node;
  return (node?.children || []).map(textOf).join("");
}
function findNode(node, match) {
  if (!node || typeof node !== "object") return null;
  if (match(node)) return node;
  for (const child of node.children || []) {
    const found = findNode(child, match);
    if (found) return found;
  }
  return null;
}
// Shape public CMS data on the server: never serialize raw records, account
// profiles, private member directories, editor markup or arbitrary attributes.
export async function readCatalog(tab, context) {
  if (!catalog[tab]) return null;
  const [slug, path, kinds] = catalog[tab];
  const page = await getPublicPage(slug, { optional: true }, context);
  if (!page) return { path, rows: [] };
  const rows = [],
    contributions = [];
  for (const section of page.sections) {
    for (const item of section.entries) {
      if (
        !kinds.includes(item.kind) ||
        typeof item.title !== "string" ||
        !item.title.trim()
      )
        continue;
      let href =
        item.url || findNode(item.node, (n) => n.tag === "a")?.attrs?.href;
      if (!safeHref(href) || href.startsWith("mailto:")) href = null;
      if (href?.startsWith("#")) href = "/" + slug + href;
      let summary =
        item.summary ||
        textOf(findNode(item.node, (n) => n.tag === "p")).trim();
      let label = "";
      if (tab === "events")
        label = [item.date, item.categoryLabel || item.source]
          .filter(Boolean)
          .join(" · ");
      if (tab === "cities")
        label = { recorded: "有活动记录", open: "开放共建" }[item.status] || "";
      if (tab === "people")
        label =
          textOf(
            findNode(item.node, (n) => n.attrs?.className === "tal-role")
          ).trim() || section.title;
      const submitted = ["member-event", "member-collaboration"].includes(
        item.kind
      );
      if (submitted) {
        href = path + "#" + encodeURIComponent(item.key);
        label = [item.city, item.date, "会员投稿"].filter(Boolean).join(" · ");
      }
      (submitted ? contributions : rows).push({
        id: section.key + "/" + item.key,
        title: item.title,
        summary: typeof summary === "string" ? summary : "",
        label,
        href,
      });
    }
  }
  return {
    path,
    rows: [...contributions, ...rows],
    description: tab !== "cities" ? page.description : "",
  };
}
