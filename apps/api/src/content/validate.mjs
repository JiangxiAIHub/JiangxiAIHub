const keyPattern = /^[a-z0-9][a-z0-9-]{0,127}$/;
const slugPattern = /^[a-z0-9][a-z0-9-]{0,127}(?:\/[a-z0-9][a-z0-9-]{0,127})?$/;
const imagePattern =
  /^(?:\/img\/[a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|svg)|\/favicon\.(?:png|svg))$/;
export const shaPattern = /^[0-9a-f]{64}$/;
// d1v Storage public object identifiers; never a URL or a path segment.
export const validFileId = (value) =>
  typeof value === "string" &&
  /^[a-zA-Z0-9._-]{1,256}$/.test(value) &&
  value !== "." &&
  value !== "..";
const storageBase = "https://storage.d1v.ai/public/files/";
export const storageURL = (fileId) => storageBase + encodeURIComponent(fileId);
export const validSlug = (value) =>
  typeof value === "string" && slugPattern.test(value);
export const validPath = (value) =>
  typeof value === "string" && imagePattern.test(value);
const obj = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const tags = new Set(
  "a article aside br circle dd details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 header img li line nav ol p path picture polyline section small source span strong summary svg time ul".split(
    " "
  )
);
const attrs = new Set(
  "alt className cx cy d dateTime decoding fill height href id loading open points r rel role src srcSet stroke strokeWidth style target type viewBox width x1 x2 y1 y2".split(
    " "
  )
);
const scalar = (value) =>
  ["string", "number", "boolean"].includes(typeof value);
const stable = (value, label) => {
  if (typeof value !== "string" || !keyPattern.test(value))
    throw new Error(`Invalid ${label} key`);
  return value;
};
function bounded(value, label, required = false) {
  if (value === undefined && !required) return;
  if (
    typeof value !== "string" ||
    value.length > 20000 ||
    (required && !value.trim())
  )
    throw new Error(`Invalid ${label}`);
}
function assertTree(value, depth = 0) {
  if (depth > 80) throw new Error("Content nesting too deep");
  if (typeof value === "string") {
    if (value.length > 20000 || /[\u0000\u0008]|<\/script/i.test(value))
      throw new Error("Unsafe content string");
  } else if (Array.isArray(value)) {
    for (const item of value) assertTree(item, depth + 1);
  } else if (obj(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (
        [
          "__proto__",
          "prototype",
          "constructor",
          "dangerouslySetInnerHTML",
          "srcdoc",
          "innerHTML",
        ].includes(key)
      )
        throw new Error("Unsafe content property");
      if (typeof item === "string") {
        if (["src", "srcSet", "favicon", "image", "imageUrl"].includes(key)) {
          if (!assetPath(item))
            throw new Error("Use a registered editorial asset");
        } else if (["href", "to", "url", "sourceUrl"].includes(key))
          assertURL(item);
      }
      assertTree(item, depth + 1);
    }
  } else if (
    value !== null &&
    typeof value !== "boolean" &&
    !(typeof value === "number" && Number.isFinite(value))
  ) {
    throw new Error("Invalid content value");
  }
}
function assertURL(value) {
  if (
    typeof value !== "string" ||
    value !== value.trim() ||
    /[\x00-\x20\\]/.test(value)
  )
    throw new Error("Unsafe content URL");
  if (value.startsWith("/") && !value.startsWith("//")) {
    try {
      const u = new URL(value, "https://local.invalid");
      const decoded = decodeURIComponent(u.pathname);
      if (
        u.origin === "https://local.invalid" &&
        !decoded.startsWith("//") &&
        !/[\\\x00-\x1f]/.test(decoded)
      )
        return;
    } catch {}
    throw new Error("Unsafe content URL");
  }
  if (value.startsWith("#")) return;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Unsafe content URL");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Unsafe content URL");
}
function validateAttrs(value) {
  if (!obj(value)) throw new Error("Invalid element attributes");
  for (const [key, item] of Object.entries(value)) {
    if (key === "style") {
      if (!obj(item)) throw new Error("Invalid content style");
      for (const [name, val] of Object.entries(item))
        if (
          !/^[a-zA-Z][a-zA-Z0-9]*$/.test(name) ||
          !scalar(val) ||
          /url\s*\(|expression\s*\(|\\|@import|javascript:/i.test(String(val))
        )
          throw new Error("Unsafe content style");
    } else if (
      (!attrs.has(key) && !/^aria-[a-z-]+$/.test(key)) ||
      !scalar(item)
    )
      throw new Error("Unsafe element attribute");
    else if (["src", "srcSet"].includes(key)) {
      if (!assetPath(item)) throw new Error("Use a registered editorial asset");
    } else if (key === "href") assertURL(item);
    else if (key === "target" && !["_blank", "_self"].includes(item))
      throw new Error("Unsafe target");
    else if (
      ["fill", "stroke"].includes(key) &&
      /url\s*\(|\\/i.test(String(item))
    )
      throw new Error("Unsafe SVG paint");
  }
}
function node(value, sectionMap, branch, depth = 0) {
  if (depth > 80) throw new Error("Rich block exceeds maximum depth");
  if (typeof value === "string") return;
  if (
    obj(value) &&
    Object.keys(value).length === 1 &&
    Object.hasOwn(value, "ref")
  ) {
    const target = sectionMap.get(value.ref);
    if (!target?.node || branch.has(value.ref))
      throw new Error("Unknown or cyclic content reference");
    node(target.node, sectionMap, new Set([...branch, value.ref]), depth + 1);
    return;
  }
  if (
    obj(value) &&
    Object.keys(value).length === 1 &&
    Object.hasOwn(value, "widget")
  ) {
    const kind = { gallery: "gallery-photo", news: "news-record" }[
      value.widget
    ];
    if (
      !["gallery", "news"].includes(value.widget) ||
      ![...sectionMap.values()].some((e) => e.kind === kind)
    )
      throw new Error("Invalid widget");
    return;
  }
  if (
    !obj(value) ||
    !tags.has(value.tag) ||
    !Array.isArray(value.children) ||
    Object.keys(value).some((k) => !["tag", "attrs", "children"].includes(k)) ||
    depth > 80
  )
    throw new Error("Unsupported rich-block element");
  validateAttrs(value.attrs);
  if (
    value.tag === "a" &&
    value.attrs.target === "_blank" &&
    !String(value.attrs.rel).split(/\s+/).includes("noopener")
  )
    throw new Error("Unsafe external link");
  for (const child of value.children)
    node(child, sectionMap, branch, depth + 1);
}
function metadata(items) {
  if (!Array.isArray(items)) throw new Error("Invalid page metadata");
  for (const item of items) {
    if (!obj(item)) throw new Error("Invalid page metadata");
    const keys = Object.keys(item);
    if (keys.length === 1 && typeof item.title === "string") continue;
    if (keys.length === 1 && obj(item["script:ld+json"])) continue; // Remix serializes structured JSON-LD.
    if (
      item.tagName === "link" &&
      item.rel === "canonical" &&
      keys.every((k) => ["tagName", "rel", "href"].includes(k))
    ) {
      assertURL(item.href);
      continue;
    }
    if (
      keys.length === 2 &&
      typeof item.content === "string" &&
      (typeof item.name === "string" || typeof item.property === "string")
    ) {
      if (
        /^(?:og|twitter):image(?::url)?$/.test(item.name || item.property) &&
        !assetPath(item.content)
      )
        throw new Error("Use a registered editorial asset");
      continue;
    }
    throw new Error("Unsupported metadata descriptor");
  }
}
function unique(items, key, label) {
  if (
    !Array.isArray(items) ||
    new Set(items.map((i) => stable(i?.[key], label))).size !== items.length
  )
    throw new Error(`Duplicate or invalid ${label}`);
}
export function validateManifest(manifest) {
  if (
    !obj(manifest) ||
    manifest.version !== 1 ||
    Object.keys(manifest).some((k) => !["version", "pages"].includes(k)) ||
    !Array.isArray(manifest.pages) ||
    !manifest.pages.length ||
    manifest.pages.length > 500
  )
    throw new Error("Unsupported editorial manifest");
  assertTree(manifest);
  const slugs = new Set();
  for (const page of manifest.pages) {
    if (!validSlug(page.slug) || slugs.has(page.slug))
      throw new Error("Duplicate or invalid page slug");
    slugs.add(page.slug);
    bounded(page.title, "page title", true);
    bounded(page.description, "page description");
    if (page.mainAttrs !== undefined) validateAttrs(page.mainAttrs);
    if (page.slug === "chrome" || page.nav !== undefined) {
      if (
        !obj(page.nav) ||
        !obj(page.nav.brand) ||
        !obj(page.nav.contact) ||
        !Array.isArray(page.nav.primary) ||
        !Array.isArray(page.nav.secondary) ||
        !assetPath(page.nav.brand.src) ||
        !assetPath(page.nav.favicon)
      )
        throw new Error("Shared navigation and brand are required");
      validateAttrs(page.nav.brand);
      for (const link of [
        ...page.nav.primary,
        ...page.nav.secondary,
        page.nav.contact,
      ]) {
        if (!obj(link)) throw new Error("Invalid navigation link");
        bounded(link.label, "navigation label", true);
        assertURL(link.href);
      }
    }
    if (page.meta !== undefined) metadata(page.meta);
    unique(page.sections, "key", "section");
    if (!page.sections.length)
      throw new Error("A page must contain at least one section");
    for (const section of page.sections) {
      stable(section.kind, "section kind");
      bounded(section.title, "section title");
      unique(section.entries, "key", "entry");
      const sectionMap = new Map(section.entries.map((e) => [e.key, e]));
      if (!sectionMap.get("root")?.node) throw new Error("No root");
      for (const entry of section.entries) {
        stable(entry.kind, "entry kind");
        bounded(entry.title, "entry title");
        bounded(entry.category, "entry category");
        bounded(entry.date, "entry date");
        if (
          !["gallery-photo", "news-record"].includes(entry.kind) ||
          entry.node !== undefined
        )
          node(entry.node, sectionMap, new Set([entry.key]));
        if (entry.kind === "gallery-photo") {
          if (!validPath(entry.src)) throw new Error("Invalid gallery image");
          for (const k of ["category", "alt", "tag", "caption"])
            bounded(entry[k], "gallery " + k, true);
        }
        if (entry.kind === "news-record") {
          stable(entry.id, "news ID");
          if (
            !["wechat", "media"].includes(entry.type) ||
            typeof entry.featured !== "boolean"
          )
            throw new Error("Invalid news type");
          for (const k of ["date", "source", "summary", "label", "category"])
            bounded(entry[k], "news " + k, entry.sourceStatus !== "missing");
          if (entry.sourceStatus === "missing") {
            if (entry.url !== null || entry.title !== "")
              throw Error("Invalid missing source");
          } else {
            bounded(entry.title, "news title", true);
            assertURL(entry.url);
          }
        }
      }
    }
  }
}
export function assetPath(value) {
  if (typeof value !== "string") return null;
  if (validPath(value)) return value;
  const oldOrigin = "https://jiangxiai.top";
  return value.startsWith(oldOrigin + "/") &&
    validPath(value.slice(oldOrigin.length))
    ? value.slice(oldOrigin.length)
    : null;
}
export function remoteURL(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\x00-\x20\\]/.test(value)
  )
    throw new Error("Invalid public asset URL");
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".local") ||
    !url.hostname.includes(".")
  )
    throw new Error("Public asset URL must be stable unsigned HTTPS");
  return url.href;
}
export function walkStrings(value, fn) {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => walkStrings(v, fn));
  if (obj(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, walkStrings(v, fn)])
    );
  return value;
}
