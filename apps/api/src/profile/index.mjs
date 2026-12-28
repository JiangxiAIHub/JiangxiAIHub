import { readFileSync } from "node:fs";
import { audit } from "../admin/store.mjs";
import { legacyAvatar } from "./avatar.mjs";
import { emptyDraft, applyPatch } from "./validation.mjs";

const schemaSQL = () =>
  readFileSync(new URL("./schema-v1.sql", import.meta.url), "utf8");
const MAX_BODY_BYTES = 16 * 1024;
const publicUser = (user) => ({
  id: user.id,
  ...(typeof user.displayName === "string" && user.displayName
    ? { displayName: user.displayName }
    : {}),
});

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

export async function readJson(request) {
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return { response: json({ error: "json_required" }, 415) };
  }
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) {
    return { response: json({ error: "too_large" }, 413) };
  }
  if (!request.body) return { response: json({ error: "invalid_json" }, 400) };
  const reader = request.body.getReader(),
    chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > MAX_BODY_BYTES) {
        await reader.cancel();
        return { response: json({ error: "too_large" }, 413) };
      }
      chunks.push(value);
    }
    return {
      input: JSON.parse(
        new TextDecoder("utf8", { fatal: true }).decode(
          Buffer.concat(chunks, size)
        )
      ),
    };
  } catch {
    return { response: json({ error: "invalid_json" }, 400) };
  } finally {
    reader.releaseLock();
  }
}

export async function createProfile({
  db,
  env = {},
  isAdmin = () => false,
  initializeSchema = true,
}) {
  if (initializeSchema) await db.exec(schemaSQL());
  const FIND =
    "SELECT draft_json, revision, completed_at FROM private_member_profiles WHERE user_id = ?";
  const UPSERT = `
    INSERT INTO private_member_profiles(user_id,draft_json,revision,completed_at,updated_at)
    VALUES(?,?,1,?,?)
    ON CONFLICT(user_id) DO UPDATE SET draft_json=excluded.draft_json,
      revision=private_member_profiles.revision+1,completed_at=excluded.completed_at,updated_at=excluded.updated_at
  `;
  const get = async (connection, id) => {
    const row = await connection.prepare(FIND).get(id);
    return row
      ? {
          data: JSON.parse(row.draft_json),
          revision: row.revision,
          completed: row.completed_at !== null,
        }
      : { data: emptyDraft(), revision: 0, completed: false };
  };
  const envelope = (user, state) => ({
    user: {
      ...publicUser(user),
      ...(isAdmin(user) ? { admin: true } : {}),
      ...(user.avatarPreset ? { avatarPreset: user.avatarPreset } : {}),
    },
    profile: {
      ...state.data,
      revision: state.revision,
      completed: state.completed,
    },
  });
  return {
    async route(request, user) {
      const url = new URL(request.url),
        path = url.pathname;
      if (path !== "/api/me" && path !== "/api/me/onboarding") return null;
      if (user)
        user = { ...user, avatarPreset: await legacyAvatar(db, user.id, env) };
      if (path === "/api/me") {
        if (request.method !== "GET")
          return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
        return json(
          user
            ? envelope(user, await get(db, user.id))
            : { user: null, profile: null }
        );
      }
      if (!["PATCH", "POST"].includes(request.method)) {
        return json({ error: "method_not_allowed" }, 405, {
          Allow: "PATCH, POST",
        });
      }
      if (!user) return json({ error: "login_required" }, 401);
      const expectedOrigin = new URL(env.PUBLIC_ORIGIN || url.origin).origin;
      if (request.headers.get("Origin") !== expectedOrigin)
        return json({ error: "forbidden_origin" }, 403);
      const owner = request.headers.get("X-Profile-Owner");
      if (owner !== null && owner !== user.id)
        return json({ error: "account_changed" }, 409);
      const precondition = request.headers.get("If-Match");
      if (precondition !== null && !/^"(0|[1-9]\d{0,14})"$/.test(precondition))
        return json({ error: "invalid_revision" }, 400);
      const parsed = await readJson(request);
      if (parsed.response) return parsed.response;
      const complete = request.method === "POST";

      // Serialize by authenticated owner, even before a first row exists. Postgres
      // uses a transaction-scoped advisory lock; SQLite serializes the write tx.
      return db.transaction(async (tx) => {
        await tx.lock("member-profile:" + user.id);
        const current = await get(tx, user.id);
        let response;
        if (current.completed)
          response = json(
            { error: "already_completed", ...envelope(user, current) },
            409
          );
        else if (
          precondition !== null &&
          precondition !== `"${current.revision}"`
        ) {
          response = json(
            { error: "stale_profile", ...envelope(user, current) },
            409
          );
        } else {
          const result = applyPatch(current.data, parsed.input, complete);
          if (result.fields)
            response = json(
              { error: "validation", fields: result.fields },
              422
            );
          else {
            const now = new Date().toISOString();
            await tx
              .prepare(UPSERT)
              .run(
                user.id,
                JSON.stringify(result.data),
                complete ? now : null,
                now
              );
            if (complete) {
              // First validated completion only. A legacy completed profile without
              // a review is still pending; an explicit admin decision always wins.
              const system = { id: "system:onboarding" };
              const created = await tx
                .prepare(
                  `INSERT INTO admin_member_reviews(user_id,status,revision,reviewed_by,reviewed_at)
                   VALUES(?,'approved',1,?,?) ON CONFLICT(user_id) DO NOTHING RETURNING revision`
                )
                .get(user.id, system.id, now);
              if (created) {
                await audit(tx, system, "member_auto_approved", user.id, null, "1", {
                  to: "approved",
                });
              }
            }
            response = json(
              envelope(user, {
                data: result.data,
                completed: complete,
                revision: current.revision + 1,
              })
            );
          }
        }
        return response;
      });
    },
  };
}
