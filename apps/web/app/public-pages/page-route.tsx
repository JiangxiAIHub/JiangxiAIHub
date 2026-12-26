import type { MetaDescriptor } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import { ContentPage } from "./RenderContent";
import NotFound from "./content/NotFound";
import type { PublicContent } from "./content-model";

export function publicMeta(page?: PublicContent | null): MetaDescriptor[] {
  if (!page)
    return [
      { title: "页面未找到 ｜ 莫西 · 智能实战笔记" },
      { name: "robots", content: "noindex, nofollow" },
    ];
  // Only expected public metadata fields. Reject script strings with HTML
  // delimiters rather than allowing DB content to alter document markup.
  const rows =
    Array.isArray(page.meta) && page.meta.length
      ? page.meta
      : [
          { title: page.title },
          { name: "description", content: page.description },
        ];
  return rows
    .filter((row) => {
      if (typeof row.title === "string") return true;
      if (row.tagName === "link")
        return (
          row.rel === "canonical" &&
          typeof row.href === "string" &&
          /^https:\/\/jiangxiai\.top\//.test(row.href)
        );
      if (Object.hasOwn(row, "script:ld+json"))
        return !/[<>]/.test(JSON.stringify(row["script:ld+json"]));
      return (
        (typeof row.name === "string" || typeof row.property === "string") &&
        typeof row.content === "string"
      );
    })
    .map((row) => {
      if (typeof row.title === "string") return { title: page.title };
      if (row.tagName === "link")
        return { tagName: "link", rel: "canonical", href: String(row.href) };
      if (Object.hasOwn(row, "script:ld+json"))
        return { "script:ld+json": row["script:ld+json"] };
      if (typeof row.name === "string")
        return {
          name: row.name,
          content:
            row.name === "description" ? page.description : String(row.content),
        };
      return { property: String(row.property), content: String(row.content) };
    }) as MetaDescriptor[];
}
export function PageRoute() {
  const { page } = useLoaderData<{ page: PublicContent | null }>();
  return page ? <ContentPage page={page} /> : <NotFound />;
}
