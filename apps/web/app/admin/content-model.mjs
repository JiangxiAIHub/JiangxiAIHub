// Operations on an isolated editable draft. Persistence is only performed by
// the server after revision checking and validation.
export const clone = (value) => structuredClone(value);
export const validKey = (value) =>
  /^[a-z0-9][a-z0-9-]{0,127}$/.test(value || "");
export const validSlug = (value) =>
  /^[a-z0-9][a-z0-9-]{0,127}(\/[a-z0-9][a-z0-9-]{0,127})?$/.test(value || "");
export const node = (tag, children = [], attrs = {}) => ({
  tag,
  attrs,
  children,
});
export const rootEntry = (value) => ({
  key: "root",
  kind: "rich-block",
  node: value,
});
export const newSection = (key, title) => ({
  key,
  kind: "page-section",
  title: title || "",
  entries: [
    rootEntry(
      node(
        "section",
        [node("div", [node("h2", [title || ""])], { className: "container" })],
        { id: key, className: "section" }
      )
    ),
  ],
});
export function newPage(slug, title, description) {
  const path = slug === "home" ? "/" : "/" + slug;
  return {
    slug,
    title,
    description,
    mainAttrs: { id: "main-content" },
    meta: [
      { title },
      { name: "description", content: description },
      {
        tagName: "link",
        rel: "canonical",
        href: "https://jiangxiai.top" + path,
      },
    ],
    sections: [
      {
        key: "intro",
        kind: "page-section",
        entries: [
          rootEntry(
            node(
              "header",
              [
                node("div", [node("h1", [title]), node("p", [description])], {
                  className: "container",
                }),
              ],
              { className: "page-hero" }
            )
          ),
        ],
      },
    ],
  };
}
export const makeKey = (base, existing) => {
  let k = base,
    i = 1;
  const set = new Set(existing);
  while (set.has(k)) k = base + "-" + ++i;
  return k;
};
export function addEntry(section, kind, key) {
  if (!validKey(key) || section.entries.some((e) => e.key === key))
    throw new Error("条目编号重复或格式不正确");
  const root = section.entries.find((e) => e.key === "root");
  if (!root?.node?.children) throw new Error("当前栏目缺少可编辑的根内容");
  let entry = { key, kind };
  if (kind === "gallery-photo") {
    Object.assign(entry, {
      category: "city",
      src: "",
      alt: "",
      caption: "",
      tag: "",
    });
    if (!hasWidget(root.node, "gallery"))
      root.node.children.push({ widget: "gallery" });
  } else if (kind === "news-record") {
    Object.assign(entry, {
      id: key,
      title: "",
      source: "",
      date: "",
      summary: "",
      url: "",
      type: "wechat",
      category: "salon",
      featured: false,
      label: "阅读原文",
    });
    if (!hasWidget(root.node, "news"))
      root.node.children.push({ widget: "news" });
  } else {
    Object.assign(entry, {
      title: "",
      node: node("article", [node("h3", [""]), node("p", [""])], {
        className: "",
      }),
    });
    root.node.children.push({ ref: key });
  }
  section.entries.push(entry);
}
function hasWidget(n, type) {
  return (
    n &&
    typeof n === "object" &&
    (n.widget === type || (n.children || []).some((c) => hasWidget(c, type)))
  );
}
function refs(n, arr = []) {
  if (n && typeof n === "object") {
    if (n.ref) arr.push(n.ref);
    (n.children || []).forEach((c) => refs(c, arr));
  }
  return arr;
}
function removeRefs(n, keys) {
  if (n && typeof n === "object" && Array.isArray(n.children)) {
    n.children = n.children.filter(
      (x) => !(x && typeof x === "object" && keys.has(x.ref))
    );
    n.children.forEach((c) => removeRefs(c, keys));
  }
}
export function cascadeKeys(section, key) {
  if (key === "root") throw new Error("根内容不能单独删除，请删除所属栏目");
  const found = new Set([key]);
  let changed = true;
  while (changed) {
    const size = found.size;
    for (const e of section.entries.filter((e) => found.has(e.key))) {
      for (const k of refs(e.node)) {
        if (
          k !== "root" &&
          !section.entries.some(
            (other) => !found.has(other.key) && refs(other.node).includes(k)
          )
        )
          found.add(k);
      }
    }
    changed = size !== found.size;
  }
  return [...found];
}
export function removeEntry(section, key) {
  const keys = new Set(cascadeKeys(section, key));
  section.entries = section.entries.filter((e) => !keys.has(e.key));
  section.entries.forEach((e) => removeRefs(e.node, keys));
}
function findRefPlace(n, key) {
  if (!n || typeof n !== "object" || !Array.isArray(n.children)) return null;
  for (let index = 0; index < n.children.length; index++) {
    if (n.children[index]?.ref === key) return { children: n.children, index };
    const found = findRefPlace(n.children[index], key);
    if (found) return found;
  }
  return null;
}
export function moveEntry(section, key, delta) {
  const i = section.entries.findIndex((e) => e.key === key),
    j = i + delta;
  if (i < 1 || j < 1 || j >= section.entries.length) return false;
  const [left, right] = [section.entries[i], section.entries[j]];
  // Widget records render in stored entry order. Rich entries render in the
  // position of their references; only swap sibling references safely.
  if (left.node || right.node) {
    if (!left.node || !right.node) return false;
    let a, b;
    for (const e of section.entries) {
      a ||= findRefPlace(e.node, left.key);
      b ||= findRefPlace(e.node, right.key);
    }
    if (!a || !b || a.children !== b.children) return false;
    [a.children[a.index], b.children[b.index]] = [
      b.children[b.index],
      a.children[a.index],
    ];
  }
  [section.entries[i], section.entries[j]] = [right, left];
  return true;
}
export function changeCounts(oldManifest, newManifest) {
  const keys = (m) => {
      const out = { pages: new Set(), sections: new Set(), entries: new Set() };
      for (const p of m.pages) {
        out.pages.add(p.slug);
        for (const s of p.sections) {
          const key = p.slug + "#" + s.key;
          out.sections.add(key);
          for (const e of s.entries) out.entries.add(key + "#" + e.key);
        }
      }
      return out;
    },
    a = keys(oldManifest),
    b = keys(newManifest),
    added = {},
    removed = {};
  for (const group of Object.keys(a)) {
    added[group] = [...b[group]].filter((x) => !a[group].has(x)).length;
    removed[group] = [...a[group]].filter((x) => !b[group].has(x)).length;
  }
  return { added, removed };
}
export function editableLeaves(tree, path = [], out = []) {
  if (typeof tree === "string") {
    if (tree.trim() || tree === "")
      out.push({ path, label: "文本", value: tree, type: "text" });
    return out;
  }
  if (!tree || typeof tree !== "object") return out;
  for (const attr of ["href", "src", "srcSet", "alt", "title"])
    if (typeof tree.attrs?.[attr] === "string")
      out.push({
        path: [...path, "attrs", attr],
        label: {
          href: "链接地址",
          src: "图片路径",
          srcSet: "响应式图片",
          alt: "图片说明",
          title: "提示",
        }[attr],
        value: tree.attrs[attr],
        type: attr,
      });
  for (const [i, child] of (tree.children || []).entries())
    editableLeaves(child, [...path, "children", i], out);
  return out;
}
export function writeLeaf(tree, path, value) {
  const copy = clone(tree);
  if (!path.length) return value;
  let target = copy;
  path.slice(0, -1).forEach((k) => (target = target[k]));
  target[path.at(-1)] = value;
  return copy;
}
