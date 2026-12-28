import { fileURLToPath } from "node:url";
import {
  AdminError,
  auditSql,
  loadEditor,
  match,
  mutate,
  plan,
  exposePlan,
  publish,
  seedInput,
  fail,
  audit,
} from "./store.mjs";
import { listMembers, getMember, reviewMember } from "./members.mjs";
import { verifyAsset } from "./assets.mjs";
import { migratePartners } from "./partners.mjs";
import {
  isAdminUser,
  listAdmins,
  setRoleByEmail,
  setRoleById,
  RoleError,
} from "../auth/roles.mjs";
const headers = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const reply = (body, status = 200) => Response.json(body, { status, headers });
async function roleChange(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof RoleError) fail(err.status, err.code);
    throw err;
  }
}
const publicUser = (user) => ({
  id: user.id,
  ...(typeof user.displayName === "string" && user.displayName
    ? { displayName: user.displayName }
    : {}),
});
async function body(request, max = 1024 * 1024) {
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    fail(415, "json_required");
  if (!request.body) fail(400, "invalid_json");
  const reader = request.body.getReader(),
    chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((bytes += value.byteLength) > max) {
        await reader.cancel();
        fail(413, "too_large");
      }
      chunks.push(value);
    }
    const input = JSON.parse(
      new TextDecoder("utf8", { fatal: true }).decode(
        Buffer.concat(chunks, bytes)
      )
    );
    if (!input || typeof input !== "object" || Array.isArray(input))
      fail(422, "validation");
    return input;
  } catch (err) {
    if (err instanceof AdminError) throw err;
    fail(400, "invalid_json");
  } finally {
    reader.releaseLock();
  }
}
const accept = new Set(["GET", "POST", "PUT", "PATCH"]);
export async function createAdmin({
  db,
  env = {},
  fetchImpl = fetch,
  rootDir = fileURLToPath(new URL("../../../..", import.meta.url)),
  seedSource,
  initializeSchema = true,
}) {
  if (initializeSchema) await db.exec(auditSql);
  // The role comes from the database row joined to the verified session; client
  // fields, display names, emails or deployment variables never confer admin.
  const isAdmin = isAdminUser;
  const locked = (fn) =>
    db.transaction(async (tx) => {
      await tx.lock("editorial-snapshot");
      return fn(tx);
    });
  return {
    isAdmin,
    async route(request, user) {
      const url = new URL(request.url),
        path = url.pathname,
        method = request.method;
      if (!path.startsWith("/api/admin/")) return null;
      try {
        if (!user) fail(401, "login_required");
        if (!isAdmin(user)) fail(403, "admin_required");
        if (!accept.has(method)) fail(405, "method_not_allowed");
        // The editor pins its reads to the account that opened the panel.
        // A different cookie must never populate that account's draft.
        if (method === "GET" && request.headers.has("X-Profile-Owner") &&
            request.headers.get("X-Profile-Owner") !== user.id)
          fail(409, "account_changed");
        if (method !== "GET") {
          if (
            request.headers.get("Origin") !==
            new URL(env.PUBLIC_ORIGIN || url.origin).origin
          )
            fail(403, "forbidden_origin");
          if (request.headers.get("X-Profile-Owner") !== user.id)
            fail(409, "account_changed");
        }
        if (path === "/api/admin/session" || path === "/api/admin/me") {
          if (method !== "GET") fail(405, "method_not_allowed");
          return reply({ admin: true, user: publicUser(user) });
        }
        if (path === "/api/admin/content") {
          if (method === "GET") return reply(await locked(loadEditor));
          if (method !== "PUT") fail(405, "method_not_allowed");
          const input = await body(request);
          if (
            Object.keys(input).some(
              (k) => !["manifest", "confirmDeletes"].includes(k)
            )
          )
            fail(422, "validation");
          return reply(
            await locked(async (tx) => {
              const current = await loadEditor(tx);
              match(request, current.revision);
              return publish(
                tx,
                user,
                current,
                plan(current, input.manifest, current.assets, env),
                "content_update",
                "snapshot",
                input.confirmDeletes
              );
            })
          );
        }
        if (path === "/api/admin/content/partner-rosters/preview" || path === "/api/admin/content/partner-rosters/commit") {
          if (method !== "POST") fail(405, "method_not_allowed");
          const input = await body(request, 1024);
          return reply(await locked(tx => migratePartners(tx, user, request, input, path.endsWith("/commit"))));
        }
        if (path === "/api/admin/content/mutate") {
          if (method !== "POST") fail(405, "method_not_allowed");
          const input = await body(request, 65536);
          if (
            Object.keys(input).some(
              (k) =>
                ![
                  "type",
                  "action",
                  "pageSlug",
                  "sectionKey",
                  "entryKey",
                  "path",
                  "position",
                  "value",
                  "confirmDeletes",
                  "confirmReplace",
                ].includes(k)
            )
          )
            fail(422, "validation");
          if (
            input.type === "asset" &&
            ["create", "update"].includes(input.action)
          ) {
            const initial = await locked(loadEditor);
            match(request, initial.revision);
            const exists = initial.assets.some((a) => a.path === input.path);
            if (input.action === "update" && !exists) fail(404, "not_found");
            if (input.action === "create" && exists) fail(409, "asset_exists");
            const asset = await verifyAsset(input, fetchImpl);
            return reply(
              await locked(async (tx) => {
                const current = await loadEditor(tx);
                match(request, current.revision);
                const assets = current.assets
                  .filter((a) => a.path !== asset.path)
                  .concat(asset);
                return publish(
                  tx,
                  user,
                  current,
                  plan(current, current.manifest, assets, env),
                  "asset_" + input.action,
                  asset.path,
                  false
                );
              })
            );
          }

          return reply(
            await locked(async (tx) => {
              const current = await loadEditor(tx);
              match(request, current.revision);
              const changed = mutate(current, input);
              return publish(
                tx,
                user,
                current,
                plan(current, changed.manifest, changed.assets, env),
                input.type + "_" + input.action,
                changed.target,
                input.confirmDeletes
              );
            })
          );
        }
        const preview = [
          "/api/admin/content/import/preview",
          "/api/admin/import/preview",
        ].includes(path);
        const commit = [
          "/api/admin/content/import/commit",
          "/api/admin/import/commit",
          "/api/admin/import/apply",
        ].includes(path);
        if (preview || commit) {
          if (method !== "POST") fail(405, "method_not_allowed");
          const input = await body(request);
          if (
            Object.keys(input).some(
              (k) =>
                ![
                  "manifest",
                  "seed",
                  "mode",
                  "previewDigest",
                  "confirm",
                  "confirmDeletes",
                ].includes(k)
            )
          )
            fail(422, "validation");
          return reply(
            await locked(async (tx) => {
              const current = await loadEditor(tx);
              match(request, current.revision);
              const next = await seedInput({
                before: current,
                body: input,
                env,
                rootDir,
                seedSource,
              });
              const result = plan(current, next.manifest, next.assets, env);
              if (preview) return exposePlan(result);
              if (
                input.confirm !== true ||
                input.previewDigest !== result.previewDigest
              )
                fail(409, "import_confirmation_required");
              return publish(
                tx,
                user,
                current,
                result,
                "content_import",
                input.mode === "community-hub-v2" ? input.mode : input.seed === true ? "legacy-seed" : "custom-manifest",
                input.confirmDeletes
              );
            })
          );
        }
        if (path === "/api/admin/assets") {
          if (method !== "GET") fail(405, "method_not_allowed");
          const data = await locked(loadEditor);
          return reply({
            revision: data.revision,
            assets: data.assets,
            counts: data.counts,
          });
        }
        if (path === "/api/admin/audit") {
          if (method !== "GET") fail(405, "method_not_allowed");
          const rows = await db
            .prepare(
              "SELECT audit_id,actor_id,action,target,prior_revision,next_revision,changes_json,created_at FROM admin_audit ORDER BY created_at DESC,audit_id LIMIT 100"
            )
            .all();
          return reply({
            items: rows.map(({ changes_json, ...row }) => ({
              ...row,
              changes: JSON.parse(changes_json),
            })),
          });
        }
        if (path === "/api/admin/admins") {
          if (method === "GET") return reply({ admins: await listAdmins(db) });
          if (method !== "POST") fail(405, "method_not_allowed");
          const input = await body(request, 4096);
          if (
            input.confirm !== true ||
            typeof input.email !== "string" ||
            Object.keys(input).some((k) => !["email", "confirm"].includes(k))
          )
            fail(422, "validation");
          return reply(
            await db.transaction(async (tx) => {
              await tx.lock("admin-roles");
              const result = await roleChange(() =>
                setRoleByEmail(tx, input.email, "admin")
              );
              if (result.changed)
                await audit(
                  tx,
                  user,
                  "admin_grant",
                  result.id,
                  "member",
                  "admin"
                );
              return {
                admin: { id: result.id, email: result.email },
                changed: result.changed,
                admins: await listAdmins(tx),
              };
            })
          );
        }
        if (path.startsWith("/api/admin/admins/")) {
          const id = decodeURIComponent(
            path.slice("/api/admin/admins/".length)
          );
          if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) fail(404, "not_found");
          if (method !== "PATCH") fail(405, "method_not_allowed");
          const input = await body(request, 4096);
          if (
            input.confirm !== true ||
            !["admin", "member"].includes(input.role) ||
            Object.keys(input).some((k) => !["role", "confirm"].includes(k))
          )
            fail(422, "validation");
          return reply(
            await db.transaction(async (tx) => {
              await tx.lock("admin-roles");
              const result = await roleChange(() =>
                setRoleById(tx, id, input.role)
              );
              if (result.changed)
                await audit(
                  tx,
                  user,
                  input.role === "admin" ? "admin_grant" : "admin_revoke",
                  result.id,
                  input.role === "admin" ? "member" : "admin",
                  input.role
                );
              return {
                changed: result.changed,
                self: result.id === user.id,
                admins: await listAdmins(tx),
              };
            })
          );
        }
        if (path === "/api/admin/members") {
          if (method !== "GET") fail(405, "method_not_allowed");
          return reply(await listMembers(db, url));
        }
        if (path.startsWith("/api/admin/members/")) {
          const id = decodeURIComponent(
            path.slice("/api/admin/members/".length)
          );
          if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) fail(404, "not_found");
          if (method === "GET")
            return reply({ member: await getMember(db, id) });
          if (method === "PATCH")
            return reply({
              member: await reviewMember(
                db,
                user,
                id,
                request,
                await body(request, 16384)
              ),
            });
          fail(405, "method_not_allowed");
        }
        fail(404, "not_found");
      } catch (err) {
        if (err instanceof AdminError)
          return reply({ error: err.code, ...err.detail }, err.status);
        return reply({ error: "admin_unavailable" }, 503);
      }
    },
  };
}
