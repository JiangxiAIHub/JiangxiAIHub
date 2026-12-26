import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import {
  assetPath,
  remoteURL,
  shaPattern,
  validPath,
  validSlug,
  validateManifest,
  walkStrings,
} from "./validate.mjs";

const ddl = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const mediaTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
};
const mediaType = (filename) =>
  mediaTypes[filename.split(".").at(-1).toLowerCase()];
const omit = (value, keys) =>
  Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.includes(key))
  );
const json = (value) => JSON.stringify(value);
const sortPosition = (a, b) => a.position - b.position;
const optional = (key, value) =>
  value === null || value === undefined ? {} : { [key]: value };
const sourceRevision = (db) =>
  db.prepare("SELECT revision FROM editorial_revision WHERE singleton=1").get();
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((k) => [k, canonical(value[k])])
      )
    : value;

export async function collectAssets({ rootDir }) {
  const entries = await readdir(join(rootDir, "img"), { withFileTypes: true });
  const filenames = [
    ...entries.map((e) => `/img/${e.name}`),
    "/favicon.png",
    "/favicon.svg",
  ].sort();
  const results = [];
  for (const path of filenames) {
    if (!validPath(path)) throw new Error("Unexpected editorial asset name");
    const filename = join(rootDir, path.slice(1));
    const stat = await lstat(filename);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024 || stat.size === 0)
      throw new Error("Unexpected editorial asset file");
    const bytes = await readFile(filename);
    results.push({
      path,
      sha256: digest(bytes),
      size: bytes.byteLength,
      mime: mediaType(path),
    });
  }
  return results;
}
function assetRows(assets, mediaMap, allowPartialMedia = false) {
  if (!Array.isArray(assets))
    throw new Error("Empty editorial asset inventory");
  const records = new Map(),
    fileIds = new Map(),
    urls = new Map();
  for (const asset of assets) {
    const { path, sha256, size, mime } = asset;
    if (
      !validPath(path) ||
      records.has(path) ||
      !shaPattern.test(sha256) ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size > 20 * 1024 * 1024 ||
      mime !== mediaType(path)
    )
      throw new Error("Invalid or duplicate editorial asset");
    records.set(path, { path, sha256, size, mime, fileId: null, url: null });
  }
  if (mediaMap !== undefined) {
    if (
      mediaMap?.version !== 1 ||
      !Array.isArray(mediaMap.assets) ||
      mediaMap.assets.length > records.size ||
      (!allowPartialMedia && mediaMap.assets.length !== records.size)
    )
      throw new Error("Incomplete public asset mapping");
    for (const remote of mediaMap.assets) {
      const row = records.get(remote.path);
      if (
        !row ||
        row.fileId ||
        remote.sha256 !== row.sha256 ||
        remote.size !== row.size ||
        remote.mediaType !== row.mime ||
        typeof remote.fileId !== "string" ||
        !/^[a-zA-Z0-9._-]{1,256}$/.test(remote.fileId) ||
        (fileIds.has(remote.fileId) &&
          fileIds.get(remote.fileId) !== row.sha256)
      )
        throw new Error("Asset mapping does not match inventory");
      const url = remoteURL(remote.url);
      if (urls.has(url) && urls.get(url) !== row.sha256)
        throw new Error("One public URL cannot identify different bytes");
      fileIds.set(remote.fileId, row.sha256);
      urls.set(url, row.sha256);
      row.fileId = remote.fileId;
      row.url = url;
    }
  }
  return [...records.values()].sort((a, b) =>
    a.path.localeCompare(b.path, "en")
  );
}

// Shared validation and revision computation for explicit imports and admin edits.
export function prepareContent({
  manifest,
  assets,
  mediaMap,
  allowPartialMedia = false,
}) {
  validateManifest(manifest);
  const media = assetRows(assets, mediaMap, allowPartialMedia),
    byPath = new Map(media.map((a) => [a.path, a]));
  walkStrings(manifest, (value) => {
    const path = assetPath(value);
    if (path && !byPath.has(path))
      throw new Error("Editorial asset is absent from inventory");
    if (
      (value.startsWith("/img/") ||
        value.startsWith("https://jiangxiai.top/img/")) &&
      !path
    )
      throw new Error("Invalid editorial asset reference");
    return value;
  });
  const revision = digest(json(canonical({ manifest, media })));
  const counts = {
    pages: manifest.pages.length,
    sections: 0,
    entries: 0,
    assets: media.length,
    remoteAssets: media.filter((a) => a.url).length,
  };
  for (const page of manifest.pages) {
    counts.sections += page.sections.length;
    for (const section of page.sections)
      counts.entries += section.entries.length;
  }
  return { manifest, media, revision, counts };
}

// Write one complete normalized snapshot atomically. Only the editorial tables
// are affected; bulk statements avoid hundreds of sequential Postgres requests.
export async function writePreparedContent(
  tx,
  { manifest, media, revision, counts }
) {
  const bulk = async (table, columns, rows) => {
    const width = columns.length,
      size = Math.min(80, Math.floor(900 / width));
    for (let offset = 0; offset < rows.length; offset += size) {
      const group = rows.slice(offset, offset + size);
      await tx
        .prepare(
          "INSERT INTO " +
            table +
            "(" +
            columns.join(",") +
            ") VALUES " +
            group
              .map(() => "(" + Array(width).fill("?").join(",") + ")")
              .join(",")
        )
        .run(...group.flat());
    }
  };
  await tx.exec(
    "DELETE FROM editorial_entries; DELETE FROM editorial_sections; DELETE FROM editorial_pages; DELETE FROM editorial_assets;"
  );
  const pages = [],
    sections = [],
    entries = [],
    assets = [];
  const pageSet = new Set(manifest.pages.map((p) => p.slug));
  for (const [position, page] of manifest.pages.entries()) {
    pages.push([
      page.slug,
      position,
      page.title,
      page.description ?? null,
      json(omit(page, ["slug", "title", "description", "sections"])),
    ]);
    for (const [sectionPosition, section] of page.sections.entries()) {
      sections.push([
        page.slug,
        section.key,
        sectionPosition,
        section.kind,
        section.title ?? null,
        json(omit(section, ["key", "kind", "title", "entries"])),
      ]);
      for (const [entryPosition, entry] of section.entries.entries()) {
        const linked =
          typeof entry.url === "string" && entry.url.startsWith("/")
            ? entry.url.slice(1).split(/[?#]/)[0] || "home"
            : null;
        entries.push([
          page.slug,
          section.key,
          entry.key,
          entryPosition,
          entry.kind,
          entry.title ?? null,
          entry.category ?? null,
          entry.date ?? null,
          pageSet.has(linked) ? linked : null,
          json(omit(entry, ["key", "kind", "title", "category", "date"])),
        ]);
      }
    }
  }
  for (const a of media)
    assets.push([a.path, a.sha256, a.size, a.mime, a.fileId, a.url]);
  await bulk(
    "editorial_pages",
    ["slug", "position", "title", "description", "attrs_json"],
    pages
  );
  await bulk(
    "editorial_sections",
    ["page_slug", "section_key", "position", "kind", "title", "attrs_json"],
    sections
  );
  await bulk(
    "editorial_entries",
    [
      "page_slug",
      "section_key",
      "entry_key",
      "position",
      "kind",
      "title",
      "category",
      "source_date",
      "related_page_slug",
      "attrs_json",
    ],
    entries
  );
  await bulk(
    "editorial_assets",
    [
      "local_path",
      "sha256",
      "size_bytes",
      "mime",
      "storage_file_id",
      "public_url",
    ],
    assets
  );
  await tx
    .prepare(
      "INSERT INTO editorial_revision(singleton,revision,imported_at) VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET revision=excluded.revision,imported_at=excluded.imported_at"
    )
    .run(revision, new Date().toISOString());
  return { revision, changed: true, ...counts };
}

// Explicit seed, never called on API startup.
export async function importContent({
  db,
  manifest,
  assets,
  mediaMap,
  replace = false,
}) {
  const prepared = prepareContent({ manifest, assets, mediaMap });
  await db.exec(ddl);
  return db.transaction(async (tx) => {
    await tx.lock("editorial-snapshot");
    const existing = await sourceRevision(tx);
    if (existing?.revision === prepared.revision)
      return {
        revision: prepared.revision,
        changed: false,
        ...prepared.counts,
      };
    if (existing && !replace)
      throw new Error(
        "Different editorial snapshot already exists; review and pass --replace explicitly"
      );
    return writePreparedContent(tx, prepared);
  });
}

async function readSnapshot(tx, revision) {
  const pageRows = await tx
    .prepare("SELECT * FROM editorial_pages ORDER BY position")
    .all();
  const sectionRows = await tx
    .prepare("SELECT * FROM editorial_sections ORDER BY page_slug,position")
    .all();
  const entryRows = await tx
    .prepare(
      "SELECT * FROM editorial_entries ORDER BY page_slug,section_key,position"
    )
    .all();
  const assetRecords = await tx
    .prepare(
      "SELECT local_path,sha256,size_bytes,mime,storage_file_id,public_url FROM editorial_assets ORDER BY local_path"
    )
    .all();
  const assetMap = new Map();
  for (const row of assetRecords) {
    if (
      !validPath(row.local_path) ||
      !shaPattern.test(row.sha256) ||
      !Number.isSafeInteger(row.size_bytes) ||
      row.size_bytes <= 0 ||
      row.mime !== mediaType(row.local_path)
    )
      throw new Error("Invalid stored editorial asset");
    const url = row.public_url === null ? null : remoteURL(row.public_url);
    const asset = {
      path: row.local_path,
      sha256: row.sha256,
      size: row.size_bytes,
      mime: row.mime,
      url: url || row.local_path,
    };
    assetMap.set(asset.path, { ...asset, mapped: !!url });
  }
  const groupedEntries = new Map(),
    groupedSections = new Map();
  for (const row of entryRows) {
    const owner = row.page_slug + "\n" + row.section_key;
    if (!groupedEntries.has(owner)) groupedEntries.set(owner, []);
    groupedEntries.get(owner).push({
      ...JSON.parse(row.attrs_json),
      key: row.entry_key,
      kind: row.kind,
      ...optional("title", row.title),
      ...optional("category", row.category),
      ...optional("date", row.source_date),
    });
  }
  for (const row of sectionRows) {
    if (!groupedSections.has(row.page_slug))
      groupedSections.set(row.page_slug, []);
    groupedSections.get(row.page_slug).push({
      ...JSON.parse(row.attrs_json),
      key: row.section_key,
      kind: row.kind,
      ...optional("title", row.title),
      entries: groupedEntries.get(row.page_slug + "\n" + row.section_key) || [],
    });
  }
  const pages = pageRows.sort(sortPosition).map((row) => ({
    ...JSON.parse(row.attrs_json),
    slug: row.slug,
    title: row.title,
    ...optional("description", row.description),
    sections: groupedSections.get(row.slug) || [],
  }));
  validateManifest({ version: 1, pages });
  const resolvedPages = walkStrings(pages, (value) => {
    const path = assetPath(value);
    if (!path) return value;
    const asset = assetMap.get(path);
    if (!asset) throw new Error("Editorial asset missing from snapshot");
    return asset.mapped ? asset.url : value; // Preserve canonical OG URLs when local.
  });
  return {
    revision,
    pages: new Map(resolvedPages.map((p) => [p.slug, p])),
    catalog: resolvedPages.map((p) => ({
      slug: p.slug,
      title: p.title,
      ...optional("description", p.description),
    })),
    assets: [...assetMap.values()].map((a) => omit(a, ["mapped"])),
    allMapped:
      assetMap.size > 0 && [...assetMap.values()].every((a) => a.mapped),
  };
}

const respond = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export async function createContent({ db, env = {} }) {
  await db.exec(ddl);
  // Only cache immutable editorial snapshot (never user/profile/cookies).
  // Each request reads its current revision; reload and acquire same lock as importer
  // when changed, so data across every table belongs to one committed snapshot.
  let cached;
  async function snapshot() {
    const state = await sourceRevision(db);
    if (!state) return null;
    if (cached?.revision === state.revision) return cached;
    return db.transaction(async (tx) => {
      await tx.lock("editorial-snapshot");
      const current = await sourceRevision(tx);
      if (!current) return null;
      if (cached?.revision !== current.revision)
        cached = await readSnapshot(tx, current.revision);
      return cached;
    });
  }
  return {
    async route(request) {
      const pathname = new URL(request.url).pathname;
      const catalog = pathname === "/api/public/pages",
        media = pathname === "/api/public/assets";
      const prefix = "/api/public/pages/";
      if (!catalog && !media && !pathname.startsWith(prefix)) return null;
      if (request.method !== "GET")
        return Response.json(
          { error: "method_not_allowed" },
          {
            status: 405,
            headers: { Allow: "GET", "Cache-Control": "no-store" },
          }
        );
      let slug;
      if (!catalog && !media) {
        try {
          slug = decodeURIComponent(pathname.slice(prefix.length));
        } catch {
          return respond({ error: "not_found" }, 404);
        }
        if (!validSlug(slug)) return respond({ error: "not_found" }, 404);
      }
      try {
        const state = await snapshot();
        if (!state) return respond({ error: "content_uninitialized" }, 503);
        if (env.REQUIRE_D1V_STORAGE === "1" && !state.allMapped)
          return respond({ error: "content_media_unavailable" }, 503);
        if (catalog)
          return respond({ pages: state.catalog, revision: state.revision });
        if (media)
          return respond({ assets: state.assets, revision: state.revision });
        const page = state.pages.get(slug);
        return page ? respond({ page }) : respond({ error: "not_found" }, 404);
      } catch {
        return respond({ error: "content_unavailable" }, 503);
      }
    },
  };
}
