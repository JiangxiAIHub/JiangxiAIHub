import { createAuth } from "./auth/index.mjs";
import { createMemberProfileRouter, isMemberProfilePath, isPublicProfilePath } from "./profile/member-profile.mjs";
import { createProfile } from "./profile/index.mjs";
import { createContent } from "./content/index.mjs";
import { createSubmissionRouter, isSubmissionPath } from "./submissions/index.mjs";
import { createAdmin } from "./admin/index.mjs";
const reply = (status, error) =>
  Response.json(
    { error },
    { status, headers: { "Cache-Control": "no-store" } }
  );
export async function createApp({
  db, env = process.env, fetchImpl = fetch, initializeSchema = true, seedSource, publicReads,
}) {
  const auth = await createAuth({ db, env, fetchImpl, initializeSchema });
  const content = await createContent({ db, env, fetchImpl, initializeSchema, publicReads });
  const admin = await createAdmin({
    db, env, fetchImpl, initializeSchema, seedSource,
    ...(seedSource ? { rootDir: null } : {}),
  });
  const profiles = await createProfile({ db, env, isAdmin: admin.isAdmin, initializeSchema });
  const submissions = createSubmissionRouter({ db, env });
  const memberProfiles = createMemberProfileRouter({ db, env });
  return async function handle(request) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health" && request.method === "GET")
      return Response.json({ status: "ok" });
    if (!url.pathname.startsWith("/api/")) return reply(404, "not_found");
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      if (
        request.headers.get("origin") !==
        new URL(env.PUBLIC_ORIGIN || url.origin).origin
      )
        return reply(403, "origin_not_allowed");
    }
    if (isPublicProfilePath(url.pathname)) return memberProfiles.publicRoute(request);
    // Public content (incl. immutable media) keeps its own caching headers.
    if (url.pathname.startsWith("/api/public/"))
      return (await content.route(request)) || reply(404, "not_found");
    let result;
    if (url.pathname.startsWith("/api/auth/"))
      result = await auth.route(request);
    else if (isMemberProfilePath(url.pathname))
      result = await memberProfiles.memberRoute(request, await auth.user(request));
    else if (isSubmissionPath(url.pathname))
      result = await submissions(request, await auth.user(request));
    else if (url.pathname.startsWith("/api/admin/"))
      result = await admin.route(request, await auth.user(request));
    else if (
      url.pathname === "/api/me" ||
      url.pathname === "/api/me/onboarding"
    )
      result = await profiles.route(request, await auth.user(request));
    if (!result) return reply(404, "not_found");
    // Rebuild mutable headers (Response.redirect supplies immutable ones).
    const out = new Response(result.body, {
      status: result.status,
      headers: result.headers,
    });
    out.headers.set("Cache-Control", "private, no-store");
    out.headers.set("Vary", "Cookie");
    out.headers.set("Referrer-Policy", "no-referrer");
    out.headers.set("X-Content-Type-Options", "nosniff");
    return out;
  };
}
