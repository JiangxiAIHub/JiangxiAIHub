import { randomUUID } from "node:crypto";
import { avatarPresets, defaultAvatar } from "./avatar.mjs";
import { emptyDraft, applyPatch, HOMETOWNS, ROLES } from "./validation.mjs";
import { readJson } from "./index.mjs";
import { isAdminUser } from "../auth/roles.mjs";
import { AdminError, fail, match } from "../admin/store.mjs";

const privatePath = "/api/member/profile",
  publicPath = "/api/public/profiles/";
const publicIdPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const defaultVisibility = Object.freeze({
  nickname: true,
  avatar: true,
  hometown: false,
  roles: false,
  school: false,
  otherRole: false,
  introduction: false,
  wechat: false,
  phone: false,
});
const visibilityKeys = Object.keys(defaultVisibility);
const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const own = Object.hasOwn;
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const response = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
function privateDraft(json) {
  // Do not copy arbitrary properties out of previously stored objects.
  const raw = JSON.parse(json);
  const out = emptyDraft();
  for (const k of Object.keys(out)) {
    if (k === "roles") {
      if (Array.isArray(raw?.roles))
        out.roles = [
          ...new Set(raw.roles.filter((r) => ROLES.includes(r))),
        ].slice(0, 2);
    } else if (typeof raw?.[k] === "string") out[k] = raw[k];
  }
  return out;
}
function visibleFlags(json) {
  const raw = JSON.parse(json),
    v = {};
  for (const key of visibilityKeys) v[key] = raw?.[key] === true;
  return v;
}
async function get(tx, id, env) {
  const row = await tx
    .prepare(
      "SELECT p.draft_json,p.completed_at,p.revision,r.status,r.revision AS review_revision FROM private_member_profiles p LEFT JOIN admin_member_reviews r ON r.user_id=p.user_id WHERE p.user_id=?"
    )
    .get(id);
  const prefs = await tx
    .prepare("SELECT * FROM private_member_profile_preferences WHERE user_id=?")
    .get(id);
  const completed = !!row?.completed_at,
    status = completed ? row.status || "pending" : "incomplete";
  return {
    data: row ? privateDraft(row.draft_json) : emptyDraft(),
    profileRevision: row?.revision ?? 0,
    completed,
    status,
    reviewRevision: row?.review_revision ?? null,
    preferences: {
      revision: prefs?.revision ?? 0,
      avatarPreset: avatarPresets.includes(prefs?.avatar_preset)
        ? prefs.avatar_preset
        : defaultAvatar(id, env),
      visibility: prefs
        ? visibleFlags(prefs.visibility_json)
        : { ...defaultVisibility },
      publicId: prefs?.public_id ?? null,
      publicationReviewRevision: prefs?.publication_review_revision ?? null,
    },
  };
}
function eligible(s) {
  return s.completed && s.status === "approved" && s.reviewRevision > 0;
}
function effectivelyPublished(s) {
  return (
    eligible(s) &&
    s.preferences.publicId !== null &&
    s.reviewRevision === s.preferences.publicationReviewRevision
  );
}
function projectFields(data, prefs) {
  // Explicit selection of typed, bounded, public fields. Neither account nor
  // membership metadata can enter this object. The reader renders as text.
  const out = {};
  const text = (key, value, max) => {
    if (
      prefs.visibility[key] === true &&
      typeof value === "string" &&
      value.trim() &&
      [...value].length <= max &&
      !/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value)
    )
      out[key] = value;
  };
  text("nickname", data.nickname, 40);
  if (prefs.visibility.avatar && avatarPresets.includes(prefs.avatarPreset))
    out.avatarPreset = prefs.avatarPreset;
  if (prefs.visibility.hometown && HOMETOWNS.includes(data.hometown))
    out.hometown = data.hometown;
  if (
    prefs.visibility.roles &&
    Array.isArray(data.roles) &&
    data.roles.length &&
    data.roles.length <= 2 &&
    data.roles.every((r) => ROLES.includes(r))
  )
    out.roles = data.roles;
  if (data.roles.includes("academic")) text("school", data.school, 100);
  if (data.roles.includes("other")) text("otherRole", data.otherRole, 100);
  text("introduction", data.introduction, 1000);
  if (
    data.contactType === "wechat" &&
    /^[a-zA-Z][a-zA-Z0-9_-]{5,31}$/.test(data.contactValue)
  )
    text("wechat", data.contactValue, 32);
  if (
    data.contactType === "phone" &&
    /^\+?[0-9 ()-]+$/.test(data.contactValue) &&
    /^\d{7,15}$/.test(data.contactValue.replace(/\D/g, ""))
  )
    text("phone", data.contactValue, 64);
  return out;
}
function envelope(user, s) {
  return {
    user: {
      id: user.id,
      ...(typeof user.displayName === "string" && user.displayName
        ? { displayName: user.displayName }
        : {}),
      avatarPreset: s.preferences.avatarPreset,
      ...(isAdminUser(user) ? { admin: true } : {}),
    },
    profile: { ...s.data, revision: s.profileRevision, completed: s.completed },
    membership: s.status,
    preferences: {
      revision: s.preferences.revision,
      avatarPreset: s.preferences.avatarPreset,
      visibility: s.preferences.visibility,
      published: effectivelyPublished(s),
      publicId: effectivelyPublished(s) ? s.preferences.publicId : null,
    },
  };
}
async function persist(tx, id, p) {
  await tx
    .prepare(
      `
      INSERT INTO private_member_profile_preferences(user_id,revision,avatar_preset,visibility_json,public_id,publication_review_revision,updated_at)
      VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,avatar_preset=excluded.avatar_preset,
        visibility_json=excluded.visibility_json,public_id=excluded.public_id,publication_review_revision=excluded.publication_review_revision,updated_at=excluded.updated_at
  `
    )
    .run(
      id,
      p.revision,
      p.avatarPreset,
      JSON.stringify(p.visibility),
      p.publicId,
      p.publicationReviewRevision,
      new Date().toISOString()
    );
}
function revoke(p) {
  p.publicId = null;
  p.publicationReviewRevision = null;
}
function priorRequire(req, rev) {
  match(req, String(rev));
}
function checkEditable(s) {
  if (!s.completed) fail(403, "onboarding_required");
}
function switchOffChanged(oldData, nextData, p) {
  for (const key of [
    "nickname",
    "hometown",
    "roles",
    "school",
    "otherRole",
    "introduction",
  ]) {
    if (!equal(oldData[key], nextData[key])) p.visibility[key] = false;
  }
  if (
    oldData.contactType !== nextData.contactType ||
    oldData.contactValue !== nextData.contactValue
  ) {
    p.visibility.wechat = false;
    p.visibility.phone = false;
  }
}
async function editProfile(tx, user, s, req, input) {
  checkEditable(s);
  priorRequire(req, s.profileRevision);
  if (
    !isObject(input) ||
    Object.keys(input).length !== 1 ||
    !own(input, "profile") ||
    !isObject(input.profile)
  )
    fail(422, "validation");
  const changed = applyPatch(s.data, input.profile, true);
  if (changed.fields) fail(422, "validation", { fields: changed.fields });
  if (equal(s.data, changed.data)) return envelope(user, s);
  const next = {
    ...s.preferences,
    revision: s.preferences.revision + 1,
    visibility: { ...s.preferences.visibility },
  };
  switchOffChanged(s.data, changed.data, next);
  if (
    !effectivelyPublished(s) ||
    !Object.keys(projectFields(changed.data, next)).length
  )
    revoke(next);
  const updated = await tx
    .prepare(
      "UPDATE private_member_profiles SET draft_json=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=? AND completed_at IS NOT NULL"
    )
    .run(
      JSON.stringify(changed.data),
      new Date().toISOString(),
      user.id,
      s.profileRevision
    );
  if (Number(updated.changes) !== 1) fail(409, "stale_revision");
  // Also bumps preferences revision if no preferences row existed, so a stale
  // public consent request cannot publish newly edited data in either race order.
  await persist(tx, user.id, next);
  return envelope(user, {
    ...s,
    data: changed.data,
    profileRevision: s.profileRevision + 1,
    preferences: next,
  });
}
async function editPreferences(tx, user, s, req, input) {
  checkEditable(s);
  priorRequire(req, s.preferences.revision);
  if (
    !isObject(input) ||
    !Object.keys(input).length ||
    Object.keys(input).some(
      (k) =>
        !["published", "avatarPreset", "visibility", "confirmContact"].includes(
          k
        )
    )
  )
    fail(422, "validation");
  if (own(input, "published") && typeof input.published !== "boolean")
    fail(422, "validation");
  if (own(input, "avatarPreset") && !avatarPresets.includes(input.avatarPreset))
    fail(422, "validation");
  if (own(input, "confirmContact") && input.confirmContact !== true)
    fail(422, "validation");
  if (
    own(input, "visibility") &&
    (!isObject(input.visibility) ||
      Object.entries(input.visibility).some(
        ([k, v]) => !visibilityKeys.includes(k) || typeof v !== "boolean"
      ))
  )
    fail(422, "validation");
  const previous = s.preferences,
    next = {
      ...previous,
      visibility: { ...previous.visibility, ...(input.visibility ?? {}) },
    };
  if (input.avatarPreset && input.avatarPreset !== previous.avatarPreset) {
    next.avatarPreset = input.avatarPreset;
    // All avatar choices are non-identifying, fixed local illustrations.
    // Retain the member's explicit avatar visibility choice.
  }
  if (input.published === false) {
    next.visibility.wechat = false;
    next.visibility.phone = false;
  }
  for (const key of ["wechat", "phone"]) {
    if (next.visibility[key] === true) {
      if (s.data.contactType !== key) fail(422, "contact_type_mismatch");
      const projected = projectFields(s.data, next);
      if (!own(projected, key)) fail(422, "contact_type_mismatch");
      if (
        ((input.visibility?.[key] === true && !previous.visibility[key]) ||
          (input.published === true && !effectivelyPublished(s))) &&
        input.confirmContact !== true
      )
        fail(422, "contact_consent_required");
    }
  }
  const wantPublic = input.published ?? effectivelyPublished(s);
  if (wantPublic) {
    if (!eligible(s)) fail(403, "member_approval_required");
    if (!Object.keys(projectFields(s.data, next)).length) {
      if (input.published === true) fail(422, "empty_public_profile");
      revoke(next);
    } else if (!effectivelyPublished(s)) {
      next.publicId = randomUUID();
      next.publicationReviewRevision = s.reviewRevision;
    }
  } else {
    revoke(next);
    // Withdrawal invalidates all contact consent even if other settings remain.
    if (input.published === false) {
      next.visibility.wechat = false;
      next.visibility.phone = false;
    }
  }
  if (equal(previous, next)) return envelope(user, s);
  next.revision = previous.revision + 1;
  await persist(tx, user.id, next);
  return envelope(user, { ...s, preferences: next });
}
export const isMemberProfilePath = (p) =>
  p === privatePath || p.startsWith(privatePath + "/");
export const isPublicProfilePath = (p) =>
  p.startsWith(publicPath) || p === publicPath.slice(0, -1);
export function createMemberProfileRouter({ db, env }) {
  return {
    async publicRoute(req) {
      const path = new URL(req.url);
      if (req.method !== "GET")
        return response({ error: "method_not_allowed" }, 405);
      const id = path.pathname.slice(publicPath.length);
      if (!publicIdPattern.test(id) || path.search)
        return response({ error: "not_found" }, 404);
      try {
        // Single statement. Both publication and current approval must match;
        // a re-review invalidates the URL even if a member is later reapproved.
        const row = await db
          .prepare(
            `
          SELECT prefs.avatar_preset,prefs.visibility_json,p.draft_json
          FROM private_member_profile_preferences prefs
          JOIN private_member_profiles p ON p.user_id=prefs.user_id
          JOIN admin_member_reviews r ON r.user_id=prefs.user_id
          WHERE prefs.public_id=? AND p.completed_at IS NOT NULL AND r.status='approved'
            AND r.revision=prefs.publication_review_revision
        `
          )
          .get(id);
        if (!row) return response({ error: "not_found" }, 404);
        const publicFields = projectFields(privateDraft(row.draft_json), {
          visibility: visibleFlags(row.visibility_json),
          avatarPreset: row.avatar_preset,
        });
        if (!Object.keys(publicFields).length)
          return response({ error: "not_found" }, 404);
        return response({ profile: { publicId: id, ...publicFields } });
      } catch {
        return response({ error: "not_found" }, 404);
      }
    },
    async memberRoute(req, user) {
      try {
        if (!user) fail(401, "login_required");
        const p = new URL(req.url).pathname,
          method = req.method;
        if (![privatePath, privatePath + "/preferences"].includes(p))
          fail(404, "not_found");
        if (
          (method === "GET" && p !== privatePath) ||
          !["GET", "PATCH"].includes(method)
        )
          fail(405, "method_not_allowed");
        const owner = req.headers.get("X-Profile-Owner");
        if ((method === "PATCH" || owner !== null) && owner !== user.id)
          fail(409, "account_changed");
        if (
          method === "PATCH" &&
          req.headers.get("Origin") !==
            new URL(env.PUBLIC_ORIGIN || req.url).origin
        )
          fail(403, "origin_not_allowed");
        let input;
        if (method === "PATCH") {
          const parsed = await readJson(req);
          if (parsed.response) return parsed.response;
          input = parsed.input;
        }
        const value = await db.transaction(async (tx) => {
          await tx.lock("member-profile:" + user.id);
          await tx.lock("member-review:" + user.id);
          const s = await get(tx, user.id, env);
          if (method === "GET") return envelope(user, s);
          if (p === privatePath) return editProfile(tx, user, s, req, input);
          return editPreferences(tx, user, s, req, input);
        });
        return response(value);
      } catch (e) {
        if (e instanceof AdminError)
          return response({ error: e.code, ...e.detail }, e.status);
        return response({ error: "profile_unavailable" }, 503);
      }
    },
  };
}
