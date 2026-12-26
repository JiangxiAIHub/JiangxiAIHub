import type { AppLoadContext } from "@remix-run/node";
import type { PublicContent } from "../public-pages/content-model";
import { requestAPI } from "./api.server";

type Options = { optional?: boolean };
const cache = new Map<string, { expires: number; page: PublicContent }>();
// Zero by default: edits/imports are reflected immediately. An installation
// may opt into a bounded, public-only in-memory cache (no session or PII).
const seconds = Number(process.env.PUBLIC_CONTENT_CACHE_SECONDS || 0);
const ttl = Number.isFinite(seconds)
  ? Math.max(0, Math.min(60, seconds)) * 1000
  : 0;

export async function getPublicPage(
  slug: string,
  options: Options & { optional: true },
  context?: AppLoadContext
): Promise<PublicContent | null>;
export async function getPublicPage(
  slug: string,
  options?: Options,
  context?: AppLoadContext
): Promise<PublicContent>;
export async function getPublicPage(
  slug: string,
  { optional = false }: Options = {},
  context?: AppLoadContext
) {
  if (!/^[a-z0-9][a-z0-9-]{0,127}(?:\/[a-z0-9][a-z0-9-]{0,127})?$/.test(slug)) {
    if (optional) return null;
    throw new Response("找不到内容", { status: 404 });
  }
  // Do not share Worker content across request contexts or origins.
  const inWorker = typeof context?.internalAPI === "function";
  const hit = inWorker ? undefined : cache.get(slug);
  if (hit && hit.expires > Date.now()) return hit.page;
  try {
    const response = await requestAPI(
      "/api/public/pages/" + encodeURIComponent(slug),
      {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
      context
    );
    if (response.status === 404 && optional) return null;
    if (!response.ok) throw new Error("Content unavailable");
    const { page } = await response.json();
    if (
      page?.slug !== slug ||
      typeof page.title !== "string" ||
      (page.description !== undefined &&
        typeof page.description !== "string") ||
      !Array.isArray(page.sections) ||
      !page.sections.length ||
      (slug === "chrome" &&
        (!page.nav?.brand ||
          !page.nav?.contact ||
          !Array.isArray(page.nav.primary) ||
          !Array.isArray(page.nav.secondary))) ||
      page.sections.some(
        (s: any) =>
          !s ||
          typeof s.key !== "string" ||
          !Array.isArray(s.entries) ||
          !s.entries.some((entry: any) => entry?.key === "root" && entry?.node)
      )
    ) {
      throw new Error("Invalid content payload");
    }
    const normalized = {
      ...page,
      description: page.description ?? "",
    } as PublicContent;
    if (!inWorker && ttl > 0) {
      // The slug allowlist for public content is normally ~16 records.
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(slug, { page: normalized, expires: Date.now() + ttl });
    }
    return normalized;
  } catch {
    // A missing seeded page or database/service failure must never look like a
    // successful static page or silently substitute a stale content snapshot.
    if (!inWorker) cache.delete(slug);
    throw new Response("社区内容暂时无法加载，请稍后再试。", { status: 503 });
  }
}
