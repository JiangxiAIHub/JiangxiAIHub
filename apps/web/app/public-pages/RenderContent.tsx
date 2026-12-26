import { createElement, Fragment, type ReactNode } from "react";
import { Link } from "@remix-run/react";
import { Gallery } from "./Gallery";
import { NewsList } from "./NewsList";
import type {
  GalleryPhoto,
  NewsRecord,
  PublicContent,
  RichNode,
  Section,
} from "./content-model";

const tags = new Set(
  "a article aside b br button circle dd details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 header img li line main nav ol p path picture polyline section small source span strong summary svg time ul footer".split(
    " "
  )
);
const voidTags = new Set(["img", "br", "source"]);
import { safeAttributes } from "./safe-attributes";
function entriesByKind<T>(section: Section, kind: string): T[] {
  return section.entries.filter((e) => e.kind === kind) as unknown as T[];
}

function render(
  node: RichNode | undefined,
  section: Section,
  branch: string[] = [],
  depth = 0
): ReactNode {
  if (depth > 80) return null;
  if (typeof node === "string" || node == null) return node;
  if (!node || typeof node !== "object") return null;
  if (node.ref) {
    const key = node.ref;
    if (branch.includes(key)) return null;
    return render(
      section.entries.find((e) => e.key === key)?.node,
      section,
      [...branch, key],
      depth + 1
    );
  }
  if (node.widget === "gallery")
    return (
      <Gallery photos={entriesByKind<GalleryPhoto>(section, "gallery-photo")} />
    );
  if (node.widget === "news")
    return (
      <NewsList news={entriesByKind<NewsRecord>(section, "news-record")} />
    );
  if (!node.tag || !tags.has(node.tag)) return null;
  const attrs = safeAttributes(node.attrs);
  if (node.tag === "button") attrs.type = "button";
  const children = voidTags.has(node.tag)
    ? []
    : (Array.isArray(node.children) ? node.children : []).map((child, i) => (
        <Fragment key={i}>{render(child, section, branch, depth + 1)}</Fragment>
      ));
  if (node.tag === "a" && attrs.href?.startsWith("/")) {
    const { href, ...rest } = attrs;
    return (
      <Link {...rest} to={href}>
        {children}
      </Link>
    );
  }
  return createElement(node.tag, attrs, ...children);
}
export function SectionContent({ section }: { section: Section }) {
  return (
    <>
      {render(section.entries.find((e) => e.key === "root")?.node, section, [
        "root",
      ])}
    </>
  );
}
export function ContentPage({ page }: { page: PublicContent }) {
  return (
    <main {...safeAttributes(page.mainAttrs)} id="main-content">
      {page.sections.map((section) => (
        <SectionContent key={section.key} section={section} />
      ))}
    </main>
  );
}
