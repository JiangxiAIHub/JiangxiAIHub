import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import {
  assetPath,
  remoteURL,
  shaPattern,
  storageURL,
  validFileId,
  validPath,
  validSlug,
  validateManifest,
  walkStrings,
} from "./validate.mjs";

const schemaSQL = () => readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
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
const MAX_ASSET = 20 * 1024 * 1024;
// Brand marks stay in the repository and are always served from the site
// itself (never uploaded to object storage or listed in a media map).
export const LOCAL_ONLY_ASSETS = new Set([
  "/favicon.png",
  "/favicon.svg",
  "/img/beian.png",
  "/img/jiangxi-ai-icon-official.png",
  "/img/jiangxi-ai-logo-official.webp",
  "/img/logo-ganke.webp",
  "/img/logo-nc-aicircle.webp",
  "/img/logo-opc.webp",
]);
export const MEDIA_ROUTE = "/api/public/media/";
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
// A map entry's optional `delivery` describes the bytes actually stored under
// its fileId when the operator uploaded a near-lossless re-encoded copy of the
// source (same media type, strictly smaller). sha256/size/mediaType still
// describe the repository source file.
function deliveryOf(remote, row) {
  if (remote.delivery === undefined) return null;
  const d = remote.delivery;
  if (
    !d ||
    typeof d !== "object" ||
    Array.isArray(d) ||
    Object.keys(d).some((k) => k !== "sha256" && k !== "size") ||
    typeof d.sha256 !== "string" ||
    !shaPattern.test(d.sha256) ||
    d.sha256 === row.sha256 ||
    !Number.isSafeInteger(d.size) ||
    d.size < 1 ||
    d.size > MAX_ASSET ||
    d.size >= row.size
  )
    throw new Error("Invalid optimized delivery copy");
  return { sha256: d.sha256, size: d.size };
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
      size > MAX_ASSET ||
      mime !== mediaType(path)
    )
      throw new Error("Invalid or duplicate editorial asset");
    records.set(path, { path, sha256, size, mime, fileId: null, url: null });
  }
  if (mediaMap !== undefined) {
    const mappable = [...records.keys()].filter(
      (path) => !LOCAL_ONLY_ASSETS.has(path)
    ).length;
    if (
      mediaMap?.version !== 1 ||
      !Array.isArray(mediaMap.assets) ||
      mediaMap.assets.length > mappable ||
      (!allowPartialMedia && mediaMap.assets.length !== mappable)
    )
      throw new Error("Incomplete public asset mapping");
    for (const remote of mediaMap.assets) {
      if (LOCAL_ONLY_ASSETS.has(remote?.path))
        throw new Error("Local-only brand asset cannot be mapped");
      const row = records.get(remote?.path);
      if (
        !row ||
        row.fileId ||
        remote.sha256 !== row.sha256 ||
        remote.size !== row.size ||
        remote.mediaType !== row.mime ||
        !validFileId(remote.fileId)
      )
        throw new Error("Asset mapping does not match inventory");
      // Identity checks key on the bytes stored under the fileId/URL.
      const stored = deliveryOf(remote, row)?.sha256 ?? row.sha256;
      if (fileIds.has(remote.fileId) && fileIds.get(remote.fileId) !== stored)
        throw new Error("Asset mapping does not match inventory");
      const url = remoteURL(remote.url);
      if (urls.has(url) && urls.get(url) !== stored)
        throw new Error("One public URL cannot identify different bytes");
      fileIds.set(remote.fileId, stored);
      urls.set(url, stored);
      row.fileId = remote.fileId;
      row.url = url;
    }
  }
  return [...records.values()].sort((a, b) =>
    a.path.localeCompare(b.path, "en")
  );
}

// Identical canonical digest for full imports and bounded editorial updates.
export function contentRevision(manifest, assets) {
  const media = [...assets].sort((a, b) => a.path.localeCompare(b.path, "en"));
  return digest(json(canonical({ manifest, media })));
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
  const revision = contentRevision(manifest, media);
  const counts = {
    pages: manifest.pages.length,
    sections: 0,
    entries: 0,
    assets: media.length,
    remoteAssets: media.filter((a) => a.url).length,
    localAssets: media.filter((a) => LOCAL_ONLY_ASSETS.has(a.path)).length,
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
  await db.exec(schemaSQL());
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

// options.proxy: render storage-backed assets through the same-origin media
// route; options.origin: canonical public origin for absolute (og:image) refs.
async function readSnapshot(tx, revision, options = {}) {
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
  const assetMap = new Map(),
    media = new Map();
  for (const row of assetRecords) {
    if (
      !validPath(row.local_path) ||
      !shaPattern.test(row.sha256) ||
      !Number.isSafeInteger(row.size_bytes) ||
      row.size_bytes <= 0 ||
      row.mime !== mediaType(row.local_path)
    )
      throw new Error("Invalid stored editorial asset");
    const local = LOCAL_ONLY_ASSETS.has(row.local_path);
    // Brand assets always render their repository path, even when an older
    // snapshot still carries a storage mapping for them.
    const url =
      local || row.public_url === null ? null : remoteURL(row.public_url);
    const fileId =
      url && validFileId(row.storage_file_id) ? row.storage_file_id : null;
    // Only objects on the fixed d1v Storage endpoint can be proxied.
    const proxied =
      fileId && url === storageURL(fileId)
        ? MEDIA_ROUTE + encodeURIComponent(fileId)
        : null;
    if (proxied) {
      if (!media.has(fileId)) media.set(fileId, new Set());
      media.get(fileId).add(row.mime);
    }
    const asset = {
      path: row.local_path,
      sha256: row.sha256,
      size: row.size_bytes,
      mime: row.mime,
      url: (options.proxy && proxied) || url || row.local_path,
    };
    assetMap.set(asset.path, {
      ...asset,
      mapped: !!url,
      local,
      storageURL: url,
      proxied,
    });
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
    if (!asset.mapped) return value; // Preserve canonical OG URLs when local.
    if (options.proxy && asset.proxied) {
      if (value === path) return asset.proxied;
      if (options.origin) return options.origin + asset.proxied;
    }
    return asset.storageURL;
  });
  const mappable = [...assetMap.values()].filter((a) => !a.local);
  return {
    revision,
    pages: new Map(resolvedPages.map((p) => [p.slug, p])),
    catalog: resolvedPages.map((p) => ({
      slug: p.slug,
      title: p.title,
      ...optional("description", p.description),
    })),
    assets: [...assetMap.values()].map((a) =>
      omit(a, ["mapped", "local", "storageURL", "proxied"])
    ),
    media,
    allMapped: mappable.length > 0 && mappable.every((a) => a.mapped),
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
const mediaFailure = (status, error, extra = {}) =>
  Response.json(
    { error },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...extra,
      },
    }
  );
const etagMatches = (header, etag) =>
  typeof header === "string" &&
  header
    .split(",")
    .map((t) => t.trim().replace(/^W\//, ""))
    .some((t) => t === "*" || t === etag);
async function readLimited(body, limit) {
  const reader = body.getReader(),
    chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export async function createContent({ db, env = {}, fetchImpl = fetch, initializeSchema = true }) {
  if (initializeSchema) await db.exec(schemaSQL());
  let origin = "";
  try {
    if (env.PUBLIC_ORIGIN) origin = new URL(env.PUBLIC_ORIGIN).origin;
  } catch {
    origin = "";
  }
  const renderOptions = {
    proxy: env.MEDIA_DELIVERY === "proxy",
    origin: origin === "null" ? "" : origin,
  };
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
        cached = await readSnapshot(tx, current.revision, renderOptions);
      return cached;
    });
  }
  // Same-origin delivery of public d1v Storage objects. The storage endpoint
  // answers with a short-lived signed redirect that cannot be cached and is
  // unreachable for some visitors; the bytes under a fileId never change, so
  // they are fetched server-side and served as an immutable resource.
  async function serveMedia(request, raw) {
    if (request.method !== "GET" && request.method !== "HEAD")
      return mediaFailure(405, "method_not_allowed", { Allow: "GET, HEAD" });
    let fileId;
    try {
      fileId = decodeURIComponent(raw);
    } catch {
      return mediaFailure(404, "not_found");
    }
    if (!validFileId(fileId)) return mediaFailure(404, "not_found");
    let mimes;
    try {
      mimes = (await snapshot())?.media.get(fileId);
    } catch {
      return mediaFailure(503, "content_unavailable");
    }
    if (!mimes) return mediaFailure(404, "not_found");
    const etag = '"' + fileId + '"',
      cacheHeaders = {
        "Cache-Control":
          "public, max-age=31536000, s-maxage=31536000, immutable",
        ETag: etag,
        "X-Content-Type-Options": "nosniff",
      };
    if (etagMatches(request.headers.get("If-None-Match"), etag))
      return new Response(null, { status: 304, headers: cacheHeaders });
    let bytes, mime;
    try {
      // Fixed upstream; no request headers, cookies or credentials forwarded.
      const upstream = await fetchImpl(storageURL(fileId), {
        method: "GET",
        redirect: "follow",
        credentials: "omit",
        headers: { Accept: [...mimes].join(", ") },
        signal: AbortSignal.timeout(15000),
      });
      mime = upstream.headers
        .get("Content-Type")
        ?.split(";")[0]
        .trim()
        .toLowerCase();
      const declared = upstream.headers.get("Content-Length");
      if (
        !upstream.ok ||
        !mimes.has(mime) ||
        (declared !== null && !(Number(declared) <= MAX_ASSET)) ||
        !upstream.body
      ) {
        await upstream.body?.cancel().catch(() => {});
        return mediaFailure(502, "media_upstream_failed");
      }
      bytes = await readLimited(upstream.body, MAX_ASSET);
      if (!bytes?.byteLength) return mediaFailure(502, "media_upstream_failed");
    } catch {
      return mediaFailure(502, "media_upstream_failed");
    }
    return new Response(request.method === "HEAD" ? null : bytes, {
      status: 200,
      headers: {
        ...cacheHeaders,
        "Content-Type": mime,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": "inline",
        "Cross-Origin-Resource-Policy": "cross-origin",
      },
    });
  }
  return {
    async route(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname.startsWith(MEDIA_ROUTE))
        return serveMedia(request, pathname.slice(MEDIA_ROUTE.length));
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
