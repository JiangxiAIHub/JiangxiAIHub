import { applyCommunityUpgrade, upgradeId } from "../content/community-upgrade.mjs";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFile, lstat } from "node:fs/promises";
import {
  LOCAL_ONLY_ASSETS,
  collectAssets,
  prepareContent,
  writePreparedContent,
} from "../content/index.mjs";
import {
  assetPath,
  validSlug,
  validPath,
  walkStrings,
} from "../content/validate.mjs";

export class AdminError extends Error {
  constructor(status, code, detail = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}
export const fail = (status, code, detail) => {
  throw new AdminError(status, code, detail);
};
const own = (o, k) => Object.hasOwn(o, k);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const omit = (o, keys) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const opt = (k, v) => (v === null || v === undefined ? {} : { [k]: v });
const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const auditSql = `
CREATE TABLE IF NOT EXISTS admin_audit (
  audit_id TEXT PRIMARY KEY NOT NULL, actor_id TEXT NOT NULL, action TEXT NOT NULL,
  target TEXT NOT NULL, prior_revision TEXT, next_revision TEXT,
  changes_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_audit_time ON admin_audit(created_at);
CREATE TABLE IF NOT EXISTS admin_member_reviews (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES auth_users(id),
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
  revision INTEGER NOT NULL CHECK(revision>0),
  reviewed_by TEXT NOT NULL, reviewed_at TEXT NOT NULL
);
`;
export async function audit(
  tx,
  user,
  action,
  target,
  prior,
  next,
  changes = {}
) {
  await tx
    .prepare(
      "INSERT INTO admin_audit(audit_id,actor_id,action,target,prior_revision,next_revision,changes_json,created_at) VALUES(?,?,?,?,?,?,?,?)"
    )
    .run(
      randomUUID(),
      user.id,
      action,
      target,
      prior ?? null,
      next ?? null,
      JSON.stringify(changes),
      new Date().toISOString()
    );
}
export const revisionOf = (tx) =>
  tx
    .prepare("SELECT revision FROM editorial_revision WHERE singleton=1")
    .get()
    .then((r) => r?.revision ?? null);
export const match = (request, revision) => {
  const header = request.headers.get("If-Match");
  if (!header) fail(428, "revision_required");
  if (header !== `"${revision ?? "uninitialized"}"`)
    fail(409, "stale_revision", { revision });
};
export function countsOf(pages, assets) {
  return {
    pages: pages.length,
    sections: pages.reduce((n, p) => n + p.sections.length, 0),
    entries: pages.reduce(
      (n, p) => n + p.sections.reduce((m, s) => m + s.entries.length, 0),
      0
    ),
    assets: assets.length,
    remoteAssets: assets.filter((a) => a.fileId && a.url).length,
    localAssets: assets.filter((a) => LOCAL_ONLY_ASSETS.has(a.path)).length,
  };
}
// Raw editor records retain original asset paths and never expose auth/profile data.
export async function loadEditor(tx) {
  const revision = await revisionOf(tx);
  const rows = await tx
    .prepare("SELECT * FROM editorial_pages ORDER BY position")
    .all();
  const sr = await tx
    .prepare("SELECT * FROM editorial_sections ORDER BY page_slug,position")
    .all();
  const er = await tx
    .prepare(
      "SELECT * FROM editorial_entries ORDER BY page_slug,section_key,position"
    )
    .all();
  const ar = await tx
    .prepare("SELECT * FROM editorial_assets ORDER BY local_path")
    .all();
  const entries = new Map(),
    sections = new Map();
  for (const e of er) {
    const group = e.page_slug + "\n" + e.section_key;
    if (!entries.has(group)) entries.set(group, []);
    entries.get(group).push({
      ...JSON.parse(e.attrs_json),
      key: e.entry_key,
      kind: e.kind,
      ...opt("title", e.title),
      ...opt("category", e.category),
      ...opt("date", e.source_date),
    });
  }
  for (const s of sr) {
    if (!sections.has(s.page_slug)) sections.set(s.page_slug, []);
    sections.get(s.page_slug).push({
      ...JSON.parse(s.attrs_json),
      key: s.section_key,
      kind: s.kind,
      ...opt("title", s.title),
      entries: entries.get(s.page_slug + "\n" + s.section_key) || [],
    });
  }
  const pages = rows.map((p) => ({
    ...JSON.parse(p.attrs_json),
    slug: p.slug,
    title: p.title,
    ...opt("description", p.description),
    sections: sections.get(p.slug) || [],
  }));
  const assets = ar.map((a) => ({
    path: a.local_path,
    sha256: a.sha256,
    size: a.size_bytes,
    mime: a.mime,
    fileId: a.storage_file_id,
    url: a.public_url,
  }));
  return {
    revision,
    manifest: { version: 1, pages },
    assets,
    counts: countsOf(pages, assets),
  };
}
function ids(manifest, assets) {
  const pages = [],
    sections = [],
    entries = [];
  for (const p of manifest.pages) {
    pages.push(p.slug);
    for (const s of p.sections) {
      sections.push(p.slug + "/" + s.key);
      for (const e of s.entries)
        entries.push(p.slug + "/" + s.key + "/" + e.key);
    }
  }
  return { pages, sections, entries, assets: assets.map((a) => a.path) };
}
export function removedFrom(before, manifest, assets) {
  const old = ids(before.manifest, before.assets),
    now = ids(manifest, assets);
  return Object.fromEntries(
    Object.keys(old).map((k) => {
      const set = new Set(now[k]);
      return [k, old[k].filter((id) => !set.has(id))];
    })
  );
}
export const anyRemoved = (removed) =>
  Object.values(removed).some((items) => items.length > 0);
function corePages(before, manifest, removed) {
  const slugs = new Set(manifest.pages.map((p) => p.slug));
  const reserved = new Set([
    "admin",
    "workspace",
    "profile",
    "api",
    "login",
    "logout",
    "404",
    "assets",
    "img",
    "robots",
    "sitemap",
    "favicon",
    "build",
  ]);
  for (const slug of slugs) {
    const first = slug.split("/")[0];
    if (
      reserved.has(first) ||
      ((first === "home" || first === "chrome") && slug !== first)
    )
      fail(422, "validation", { message: "该页面地址与系统路由冲突。" });
  }

  // Always preserve the shared navigation and home page; neither is a removable article.
  if (!slugs.has("home") || !slugs.has("chrome"))
    fail(422, "validation", { message: "首页和公共导航/页脚必须保留。" });
  // A site-level page deletion must also remove links to it (reference paths only,
  // not user data or unvalidated external documents).
  if (removed.pages.length) {
    const deleted = new Set(removed.pages.map((p) => "/" + p));
    walkStrings(manifest, (value) => {
      const relative = value.startsWith("https://jiangxiai.top/")
        ? value.slice("https://jiangxiai.top".length)
        : value;
      if (deleted.has(relative.split(/[?#]/)[0]))
        fail(422, "validation", {
          message: "请先移除指向待删除页面的站内链接。",
        });
      return value;
    });
  }
}
function mapped(assets) {
  return {
    version: 1,
    assets: assets
      // Older snapshots may still carry storage rows for brand assets, which
      // now always render locally; they are dropped on the next publish.
      .filter((a) => a.fileId && a.url && !LOCAL_ONLY_ASSETS.has(a.path))
      .map((a) => ({
        path: a.path,
        sha256: a.sha256,
        size: a.size,
        mediaType: a.mime,
        fileId: a.fileId,
        url: a.url,
      })),
  };
}
export function plan(before, manifest, assets, env) {
  let prepared;
  try {
    if (
      !object(manifest) ||
      manifest.version !== 1 ||
      !Array.isArray(manifest.pages)
    )
      throw new Error("Invalid manifest");
    prepared = prepareContent({
      manifest,
      assets: assets.map((a) => omit(a, ["fileId", "url"])),
      mediaMap: mapped(assets),
      allowPartialMedia: true,
    });
  } catch (error) {
    fail(422, "validation", { message: safeValidation(error) });
  }
  if (
    env.REQUIRE_D1V_STORAGE === "1" &&
    (prepared.counts.remoteAssets + prepared.counts.localAssets !==
      prepared.counts.assets ||
      !prepared.counts.assets)
  )
    fail(422, "media_mapping_required", {
      message: "尚未验证全部 d1v 图片映射；请先完成存储导入。",
    });
  const removed = removedFrom(before, manifest, assets);
  corePages(before, manifest, removed);
  return {
    prepared,
    removed,
    revision: before.revision,
    previewDigest: digest({
      base: before.revision,
      next: prepared.revision,
      removed,
    }),
    unchanged: prepared.revision === before.revision,
  };
}
function safeValidation(err) {
  // Only stable validation messages emitted by our schema; never include DB/driver secrets or client content.
  const m =
    typeof err?.message === "string"
      ? err.message
      : "Invalid editorial snapshot";
  return /^[A-Za-z][A-Za-z0-9 ._-]{1,140}$/.test(m)
    ? m
    : "内容格式或引用无效。";
}
export function exposePlan(result) {
  return {
    revision: result.revision,
    previewDigest: result.previewDigest,
    counts: result.prepared.counts,
    removed: result.removed,
    unchanged: result.unchanged,
  };
}
export async function publish(
  tx,
  user,
  before,
  result,
  action,
  target,
  confirmDeletes
) {
  if (anyRemoved(result.removed) && confirmDeletes !== true)
    fail(409, "delete_confirmation_required", {
      removed: result.removed,
      revision: before.revision,
    });
  if (!result.unchanged) {
    await writePreparedContent(tx, result.prepared);
    const deleted = Object.fromEntries(
      Object.entries(result.removed).map(([k, items]) => [k, items.length])
    );
    await audit(
      tx,
      user,
      action,
      target,
      before.revision,
      result.prepared.revision,
      { counts: result.prepared.counts, removed: deleted }
    );
  }
  return loadEditor(tx);
}
export async function seedInput({ before, body, env, rootDir, seedSource }) {
  if (body.mediaMap !== undefined || body.assets !== undefined)
    fail(422, "unverified_media_mapping");
  if (body.mode === upgradeId) {
    if (body.seed !== undefined || body.manifest !== undefined)
      fail(422, "validation", { message: "社区升级不接受替换清单。" });
    if (!before.revision) fail(409, "uninitialized_content", { message: "空数据库请先使用内置清单。" });
    const unmappable = before.assets.filter(a => LOCAL_ONLY_ASSETS.has(a.path) && (a.fileId || a.url));
    if (unmappable.length) fail(409, "community_migration_conflict", {
      message: "旧站仍有本地品牌图片的历史远端映射，请先人工核对。", paths: unmappable.map(a => a.path), count: unmappable.length
    });
    const { manifest, conflicts } = applyCommunityUpgrade(before.manifest);
    if (conflicts.length) fail(409, "community_migration_conflict", {
      message: "部分待迁移内容已有编辑，未写入。请先核对差异。",
      paths: conflicts.slice(0, 30), count: conflicts.length
    });
    return { manifest, assets: before.assets };
  }
  if (body.seed === true && body.manifest !== undefined)
    fail(422, "validation", { message: "请选择初始化或自定义清单之一。" });
  if (body.seed !== true) {
    if (!body.manifest) fail(422, "validation", { message: "缺少导入清单。" });
    return { manifest: body.manifest, assets: before.assets };
  }
  let manifest, inventory;
  try {
    if (seedSource) {
      const source = await seedSource();
      manifest = source.manifest;
      inventory = source.assets;
    } else {
      manifest = JSON.parse(
        await readFile(
          join(rootDir, "apps/api/content/public-pages.json"),
          "utf8"
        )
      );
      inventory = await collectAssets({ rootDir });
    }
  } catch {
    fail(503, "seed_unavailable");
  }
  const mode = body.mode ?? (env.REQUIRE_D1V_STORAGE === "1" ? "d1v" : "local");
  if (!["local", "d1v"].includes(mode))
    fail(422, "validation", { message: "未知媒体导入模式。" });
  if (mode === "local" && env.REQUIRE_D1V_STORAGE === "1")
    fail(422, "media_mapping_required");
  let map;
  if (mode === "d1v") {
    try {
      // Serverless previews have no writable persistent filesystem. A
      // verified storage receipt can be installed by the operator in the
      // dedicated project's server-only environment instead of a local file.
      const injected = env.EDITORIAL_MEDIA_MAP_JSON;
      if (typeof injected === "string" && injected.trim()) {
        if (Buffer.byteLength(injected) > 1024 * 1024)
          throw Error("map too large");
        map = JSON.parse(injected);
      } else {
        if (seedSource) throw Error("Worker needs server-side verified media map");
        const file =
          env.D1V_MEDIA_MAP || join(rootDir, ".data/d1v-assets.json");
        const stat = await lstat(file);
        if (!stat.isFile() || stat.size > 1024 * 1024) throw Error("bad file");
        map = JSON.parse(await readFile(file, "utf8"));
      }
      if (
        !Array.isArray(map.assets) ||
        !map.assets.every(
          (a) =>
            typeof a.fileId === "string" &&
            a.fileId !== "." &&
            a.fileId !== ".." &&
            a.url ===
              "https://storage.d1v.ai/public/files/" +
                encodeURIComponent(a.fileId)
        )
      )
        throw Error("Invalid storage URL");
      // Only the server-approved migration map; exact source bytes and all files verified.
      // Maps generated before brand assets became local-only may list them;
      // this trusted server-side input is tolerated by dropping those rows.
      const checked = prepareContent({
        manifest,
        assets: inventory,
        mediaMap: {
          ...map,
          assets: map.assets.filter((a) => !LOCAL_ONLY_ASSETS.has(a?.path)),
        },
      });
      inventory = checked.media;
    } catch {
      fail(422, "media_mapping_required", {
        message: "没有有效、完整的服务器端 d1v 图片映射。",
      });
    }
  } else {
    // Local seed may preserve already registered matching remote objects. Never downgrade silently.
    inventory = inventory.map((a) => {
      const existing = before.assets.find(
        (x) =>
          x.path === a.path &&
          x.sha256 === a.sha256 &&
          x.size === a.size &&
          x.mime === a.mime
      );
      return existing?.fileId ? existing : { ...a, fileId: null, url: null };
    });
  }
  return { manifest, assets: inventory };
}
function index(list, predicate) {
  const i = list.findIndex(predicate);
  if (i < 0) fail(404, "not_found");
  return i;
}
const insert = (list, position, value) => {
  const n = position === undefined ? list.length : position;
  if (!Number.isInteger(n) || n < 0 || n > list.length)
    fail(422, "validation", { message: "排序位置无效。" });
  list.splice(n, 0, value);
};
function removeRefs(node, key) {
  if (!object(node) || !Array.isArray(node.children)) return;
  node.children = node.children.filter(
    (n) => !(object(n) && n.ref === key && Object.keys(n).length === 1)
  );
  for (const n of node.children) removeRefs(n, key);
}
function appendRef(section, key) {
  const root = section.entries.find((e) => e.key === "root");
  if (!root?.node || !Array.isArray(root.node.children))
    fail(422, "validation", { message: "请先为栏目配置可容纳条目的根节点。" });
  root.node.children.push({ ref: key });
}
function refParents(node, key, result = []) {
  if (!object(node) || !Array.isArray(node.children)) return result;
  if (node.children.some((n) => object(n) && n.ref === key)) result.push(node);
  for (const child of node.children) refParents(child, key, result);
  return result;
}
function reorderRef(section, key) {
  const root = section.entries.find((e) => e.key === "root");
  const parents = refParents(root?.node, key);
  if (parents.length !== 1)
    fail(422, "validation", { message: "条目的引用结构不支持独立排序。" });
  const parent = parents[0],
    keys = new Set(
      parent.children
        .filter((n) => object(n) && typeof n.ref === "string")
        .map((n) => n.ref)
    );
  const desired = section.entries
    .filter((e) => keys.has(e.key))
    .map((e) => e.key);
  if (desired.length !== keys.size) fail(422, "validation");
  const before = parent.children
    .filter((n) => object(n) && keys.has(n.ref))
    .map((n) => n.ref);
  if (before.every((v, i) => v === desired[i]))
    fail(422, "validation", {
      message: "该排序不会改变页面展示顺序，请调整同级条目。",
    });
  let i = 0;
  parent.children = parent.children.map((n) =>
    object(n) && keys.has(n.ref) ? { ref: desired[i++] } : n
  );
}
export function mutate(before, body) {
  const {
    type,
    action,
    pageSlug,
    sectionKey,
    entryKey,
    path,
    position,
    value,
  } = body;
  if (
    !["page", "section", "entry", "asset"].includes(type) ||
    !["create", "update", "move", "delete"].includes(action)
  )
    fail(422, "validation");
  const manifest = structuredClone(before.manifest),
    assets = structuredClone(before.assets);
  if (type === "asset") {
    if (action !== "delete")
      fail(422, "unverified_media_mapping", {
        message: "新增或替换媒体必须通过已验证的 d1v 存储导入。",
      });
    const idx = index(assets, (a) => a.path === path);
    // Existing public assets cannot be removed while referenced by content.
    let used = false;
    walkStrings(manifest, (v) => {
      if (assetPath(v) === path) used = true;
      return v;
    });
    if (used) fail(409, "asset_in_use");
    assets.splice(idx, 1);
    return { manifest, assets, target: path };
  }
  const pages = manifest.pages;
  let list = pages,
    field = "slug",
    key = pageSlug,
    section;
  if (type !== "page") {
    const p = pages[index(pages, (p) => p.slug === pageSlug)];
    list = p.sections;
    field = "key";
    key = sectionKey;
    if (type === "entry") {
      section = list[index(list, (s) => s.key === sectionKey)];
      list = section.entries;
      key = entryKey;
    }
  }
  const target = [pageSlug, sectionKey, entryKey]
    .filter((x) => typeof x === "string")
    .join("/");
  if (action === "create") {
    if (
      !object(value) ||
      typeof value[field] !== "string" ||
      list.some((x) => x[field] === value[field])
    )
      fail(422, "validation");
    insert(list, position, structuredClone(value));
    if (type === "entry" && value.key !== "root" && value.node)
      appendRef(section, value.key);
  } else {
    const i = index(list, (x) => x[field] === key);
    if (action === "delete") {
      if (type === "entry" && key === "root")
        fail(422, "validation", {
          message: "不能删除栏目根节点；请删除整个栏目。",
        });
      list.splice(i, 1);
      if (type === "entry") for (const e of list) removeRefs(e.node, key);
    } else if (action === "move") {
      if (type === "entry" && key === "root") fail(422, "validation");
      const [item] = list.splice(i, 1);
      insert(list, position, item);
      if (type === "entry" && item.node && position !== i)
        reorderRef(section, key);
    } else {
      if (
        !object(value) ||
        (own(value, field) && value[field] !== key) ||
        (type === "page" && own(value, "sections")) ||
        (type === "section" && own(value, "entries"))
      )
        fail(422, "validation", {
          message: "记录标识不可修改，子记录须独立操作。",
        });
      list[i] = { ...list[i], ...value, [field]: key };
    }
  }
  return { manifest, assets, target: target || value?.[field] || type };
}
