// Fixed editorial change, not a source of runtime page data.
export const rosterTargets = [
  ["home", "home-proof-04", "root"],
  ["about", "partner-10", "root"],
];
const link = "https://d1v.ai/";
const onlyContent = (nodes) =>
  Array.isArray(nodes)
    ? nodes.filter((n) => !(typeof n === "string" && !n.trim()))
    : [];
const isD1VLabel = (text) => /^(?:d1v|d1v\.ai)$/i.test(text.trim());
const isD1VHost = (href) => {
  try {
    return /^(?:www\.)?d1v\.ai$/i.test(new URL(href).hostname);
  } catch {
    return false;
  }
};
function patchEntry(entry) {
  if (entry?.kind !== "rich-block" || !entry.node) return null;
  const lists = [];
  const walk = (n) => {
    if (n?.attrs?.className?.split(/\s+/).includes("partner-roster"))
      lists.push(n);
    if (Array.isArray(n?.children)) n.children.forEach(walk);
  };
  walk(entry.node);
  const [list] = lists;
  if (lists.length !== 1 || list.tag !== "ul") return null;
  const items = onlyContent(list.children);
  if (!items.length || items.some((n) => n?.tag !== "li")) return null;
  let found = 0;
  for (const item of items) {
    const parts = onlyContent(item.children);
    if (parts.length !== 1) return null;
    const [part] = parts;
    if (typeof part === "string") {
      if (isD1VLabel(part)) return null; // Never replace an editor's ambiguous entry.
      continue;
    }
    const label = onlyContent(part?.children),
      href = part?.attrs?.href;
    if (
      part?.tag !== "a" ||
      typeof href !== "string" ||
      label.length !== 1 ||
      typeof label[0] !== "string"
    )
      return null;
    if (isD1VLabel(label[0]) || isD1VHost(href)) {
      if (
        label[0].trim() !== "D1V" ||
        ![link, link.slice(0, -1)].includes(href) ||
        ++found > 1
      )
        return null;
    }
  }
  if (!found) {
    list.children.push(
      {
        tag: "li",
        attrs: {},
        children: [{ tag: "a", attrs: { href: link }, children: ["D1V"] }],
      },
      " "
    );
  }
  return {
    before: items.length,
    after: items.length + (found ? 0 : 1),
    change: found ? "unchanged" : "append",
  };
}

// Preserve all other nodes, extra partners, whitespace, fields, and ordering.
export function appendD1VToRosters(manifest) {
  const next = structuredClone(manifest),
    targets = [],
    conflicts = [];
  for (const [page, section, key] of rosterTargets) {
    const rows = next.pages
      .filter((p) => p.slug === page)
      .flatMap((p) => p.sections.filter((s) => s.key === section))
      .flatMap((s) => s.entries.filter((e) => e.key === key));
    const path = [page, section, key].join("/");
    const diff = rows.length === 1 && patchEntry(rows[0]);
    if (!diff) conflicts.push(path);
    else targets.push({ path, ...diff });
  }
  return conflicts.length ? { conflicts } : { manifest: next, targets };
}
