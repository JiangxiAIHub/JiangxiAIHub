import { createElement, Fragment, type ReactNode } from "react";
import { Link } from "@remix-run/react";
import { PartnerIdentity, RiverContours } from "./CommunityDetails";
import { Gallery } from "./Gallery";
import { NewsList } from "./NewsList";
import { Icon } from "../components/Icon";
import { BrandIdentity, isOfficialBrand } from "../components/BrandIdentity";
import { chooseIcon, type IconAncestor } from "./icon-rules";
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

function textOf(
  node: RichNode | undefined,
  section: Section,
  depth = 0
): string {
  if (depth > 40 || node == null) return "";
  if (typeof node === "string") return node;
  if (node.ref)
    return textOf(
      section.entries.find((e) => e.key === node.ref)?.node,
      section,
      depth + 1
    );
  return (Array.isArray(node.children) ? node.children : [])
    .map((child) => textOf(child, section, depth + 1))
    .join("");
}
function render(
  node: RichNode | undefined,
  section: Section,
  branch: string[] = [],
  depth = 0,
  anc: IconAncestor[] = []
): ReactNode {
  if (depth > 80) return null;
  if (typeof node === "string" || node == null) return node;
  if (!node || typeof node !== "object") return null;
  if (node.ref) {
    const key = node.ref;
    if (branch.includes(key)) return null;
    const entry = section.entries.find((e) => e.key === key);
    if (entry?.kind === "member-event" || entry?.kind === "member-collaboration")
      return <article id={entry.key} className="member-event-card">
        <p className="member-event-meta">{typeof entry.city === "string" ? entry.city : ""}{typeof entry.date === "string" && <> · <time dateTime={entry.date}>{entry.date}</time></>}</p>
        <h3>{entry.title}</h3>
        {typeof entry.summary === "string" && <p>{entry.summary}</p>}
      </article>;
    return render(
      entry?.node,
      section,
      [...branch, key],
      depth + 1,
      anc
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
  const cls = new Set(
    typeof attrs.className === "string" ? attrs.className.split(/\s+/) : []
  );
  if (
    node.tag === "img" &&
    cls.has("brand-logo") &&
    isOfficialBrand(attrs.src)
  ) {
    return <BrandIdentity attributes={attrs} />;
  }
  if (node.tag === "details" && cls.has("faq-item"))
    attrs.name = "jx-faq-" + section.key;
  const here = [...anc, { tag: node.tag, cls }];
  // Put entry tasks before supplemental reading in DOM (including keyboard
  // order); keep every other CMS child untouched and keep its own order.
  const sourceChildren = Array.isArray(node.children) ? [...node.children] : [];
  if (cls.has("cta-wrap")) {
    const paths = sourceChildren.findIndex(n => typeof n === "object" && n?.attrs?.className === "cta-paths");
    if (paths >= 0) sourceChildren.unshift(...sourceChildren.splice(paths, 1));
  }
  // Keep the two editorial nodes intact, but wrap the statistics and note as a
  // single reading group. Neither negative margins nor absolute overlays.
  if (cls.has("hero-layout")) {
    const stat = sourceChildren.findIndex(n => typeof n === "object" && n?.attrs?.className === "hero-stats");
    const note = sourceChildren.findIndex(n => typeof n === "object" && n?.attrs?.className === "hero-data-note");
    if (stat >= 0 && note > stat && sourceChildren.slice(stat + 1, note).every(c => typeof c === "string" && !c.trim())) {
      sourceChildren.splice(stat, note - stat + 1, {
        tag: "div", attrs: { className: "hero-readout" },
        children: sourceChildren.slice(stat, note + 1)
      });
    }
  }
  const children: ReactNode[] = voidTags.has(node.tag)
    ? []
    : sourceChildren.map((child, i) => (
        <Fragment key={i}>
          {render(child, section, branch, depth + 1, here)}
        </Fragment>
      ));
  // Decorative, aria-hidden icon chosen from structure and text already present.
  const icon = voidTags.has(node.tag)
    ? null
    : chooseIcon(node.tag, cls, anc, () => textOf(node, section));
  if (icon)
    children.unshift(
      <Icon
        key="icon"
        name={icon.name}
        className={icon.tone === "accent" ? "jx-ico--accent" : undefined}
      />
    );
  if (cls.has("city-banner-content")) children.unshift(<RiverContours key="river" />);
  if (node.tag === "li" && anc.at(-1)?.cls.has("partner-roster")) {
    return <li {...attrs}><PartnerIdentity name={textOf(node, section)} plainName={sourceChildren.every(child => typeof child === "string")}>{children}</PartnerIdentity></li>;
  }
  if (node.tag === "a" && attrs.href?.startsWith("/")) {
    const { href, ...rest } = attrs;
    return (
      <Link {...rest} to={href}>
        {children}
      </Link>
    );
  }
  // Clip only the documentary photograph. Its caption and every control stay still.
  if (node.tag === "img" && anc[anc.length - 1]?.cls.has("hero-photo"))
    return <div className="jx-scene-frame">{createElement("img", attrs)}</div>;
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
