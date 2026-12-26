// Public content is a constrained semantic tree, not executable markup.
// Stored section/entry ordering is preserved. Widgets own interactive state;
// the data controls labels, articles, images and structured editorial content.
export type RichNode =
  | string
  | {
      tag?: string;
      attrs?: Record<string, unknown>;
      children?: RichNode[];
      ref?: string;
      widget?: string;
    };
export type Entry = {
  key: string;
  kind: string;
  title?: string;
  node?: RichNode;
  [field: string]: unknown;
};
export type Section = {
  key: string;
  kind: string;
  title?: string;
  entries: Entry[];
};
export type NavItem = { label: string; href: string };
export type ChromeData = {
  brand: Record<string, unknown>;
  primary: NavItem[];
  secondary: NavItem[];
  contact: NavItem;
  favicon?: string;
};
export type PublicContent = {
  slug: string;
  title: string;
  description: string;
  mainAttrs?: Record<string, unknown>;
  meta?: Record<string, unknown>[];
  sections: Section[];
  nav?: ChromeData;
};
export type GalleryPhoto = {
  category: string;
  src: string;
  alt: string;
  tag: string;
  caption: string;
};
export type NewsRecord = {
  id: string;
  type: string;
  category: string;
  featured: boolean;
  title: string;
  source: string;
  date: string;
  summary: string;
  label: string;
  url: string;
};
