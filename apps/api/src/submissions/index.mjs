import { createHash, randomUUID } from "node:crypto";
import { isAdminUser } from "../auth/roles.mjs";
import {
  AdminError,
  audit,
  fail,
  loadEditor,
  match,
  mutate,
  plan,
  publish,
} from "../admin/store.mjs";

const memberPath = "/api/member/submissions";
const adminPath = "/api/admin/submissions";
const idPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const statusValues = ["pending", "published", "rejected"];
const destinations = Object.freeze({
  event: {
    pageSlug: "events",
    sectionKey: "community-member-events",
    sectionKind: "member-event-list",
    entryKind: "member-event",
    heading: "会员活动",
  },
  collaboration: {
    pageSlug: "solutions",
    sectionKey: "community-member-collaborations",
    sectionKind: "member-collaboration-list",
    entryKind: "member-collaboration",
    heading: "会员共创提案",
  },
});
const bare = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const answer = (json, status = 200) =>
  Response.json(json, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
      "X-Content-Type-Options": "nosniff",
    },
  });
export const isSubmissionPath = (p) =>
  [memberPath, adminPath].some(
    (base) => p === base || p.startsWith(base + "/")
  );
const item = (r) => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  city: r.city,
  eventDate: r.event_date,
  summary: r.summary,
  status: r.status,
  revision: r.revision,
  createdAt: r.created_at,
  reviewedAt: r.reviewed_at,
});
async function json(req) {
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    fail(415, "json_required");
  if (!req.body) fail(400, "invalid_json");
  const chunks = [],
    reader = req.body.getReader();
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.length) > 8192) {
        await reader.cancel();
        fail(413, "too_large");
      }
      chunks.push(value);
    }
    const v = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks, size)
      )
    );
    if (!bare(v)) fail(422, "validation");
    return v;
  } catch (e) {
    if (e instanceof AdminError) throw e;
    fail(400, "invalid_json");
  } finally {
    reader.releaseLock();
  }
}
function checkKeys(obj, keys) {
  if (Object.keys(obj).some((k) => !keys.includes(k))) fail(422, "validation");
}
function text(value, min, max, multiline = false) {
  if (typeof value !== "string") fail(422, "validation");
  const v = value.trim().normalize("NFC");
  if (
    v.length < min ||
    v.length > max ||
    /[<>\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v) ||
    (!multiline && /\s{2,}|\n/u.test(v))
  )
    fail(422, "validation");
  return v;
}
function submissionData(v) {
  checkKeys(v, ["kind", "title", "city", "eventDate", "summary", "requestId"]);
  if (
    typeof v.kind !== "string" ||
    !Object.hasOwn(destinations, v.kind) ||
    typeof v.requestId !== "string" ||
    !idPattern.test(v.requestId)
  )
    fail(422, "validation");
  if (v.kind === "event") {
    if (
      typeof v.eventDate !== "string" ||
      !/^[12]\d{3}-\d{2}-\d{2}$/.test(v.eventDate)
    )
      fail(422, "validation");
    const date = new Date(v.eventDate + "T00:00:00Z");
    if (
      Number.isNaN(date.valueOf()) ||
      date.toISOString().slice(0, 10) !== v.eventDate
    )
      fail(422, "validation");
  } else if (v.eventDate !== undefined) fail(422, "validation");
  return {
    kind: v.kind,
    title: text(v.title, 2, 80),
    city: text(v.city, 2, 32),
    eventDate: v.eventDate ?? null,
    summary: text(v.summary, 10, 1000, true),
  };
}
async function membership(tx, id) {
  const r = await tx
    .prepare(
      "SELECT p.completed_at,r.status FROM private_member_profiles p LEFT JOIN admin_member_reviews r ON r.user_id=p.user_id WHERE p.user_id=?"
    )
    .get(id);
  return r?.completed_at ? r.status || "pending" : "incomplete";
}
const approved = (state) => {
  if (state !== "approved")
    fail(
      403,
      state === "incomplete"
        ? "onboarding_required"
        : "member_approval_required"
    );
};
async function requireModerator(tx, user) {
  await tx.lock("admin-roles");
  const actor = await tx
    .prepare("SELECT id,email,role FROM auth_users WHERE id=?")
    .get(user.id);
  if (!isAdminUser(actor)) fail(403, "admin_required");
}
async function list(tx, url, user, admin) {
  if (admin) await requireModerator(tx, user);
  if (
    [...url.searchParams.keys()].some(
      (k) =>
        !(admin ? ["status", "limit", "offset"] : ["limit", "offset"]).includes(
          k
        )
    )
  )
    fail(422, "validation");
  const limit = Number(url.searchParams.get("limit") ?? 20),
    offset = Number(url.searchParams.get("offset") ?? 0),
    status = url.searchParams.get("status");
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 1000000 ||
    (status !== null && !statusValues.includes(status))
  )
    fail(422, "validation");
  const filter = admin ? (status ? "WHERE status=?" : "") : "WHERE author_id=?",
    args = admin ? (status ? [status] : []) : [user.id];
  const { n } = await tx
    .prepare("SELECT COUNT(*) AS n FROM private_member_submissions " + filter)
    .get(...args);
  const rows = await tx
    .prepare(
      "SELECT id,kind,title,city,event_date,summary,status,revision,created_at,reviewed_at FROM private_member_submissions " +
        filter +
        " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?"
    )
    .all(...args, limit, offset);
  const result = { items: rows.map(item), total: Number(n), limit, offset };
  if (!admin) {
    result.membership = await membership(tx, user.id);
    result.canSubmit = result.membership === "approved";
  }
  return result;
}
async function submit(tx, user, source) {
  const data = submissionData(source),
    key = source.requestId.toLowerCase();
  await tx.lock("member-review:" + user.id);
  approved(await membership(tx, user.id));
  const digest = createHash("sha256")
    .update(JSON.stringify(data))
    .digest("hex");
  const old = await tx
    .prepare(
      "SELECT * FROM private_member_submissions WHERE author_id=? AND request_id=?"
    )
    .get(user.id, key);
  if (old) {
    if (old.payload_digest !== digest) fail(409, "request_id_conflict");
    return answer({ item: item(old) }, 200);
  }
  const now = new Date(),
    since = new Date(now.valueOf() - 86400000).toISOString();
  const { n } = await tx
    .prepare(
      "SELECT COUNT(*) AS n FROM private_member_submissions WHERE author_id=? AND created_at>=?"
    )
    .get(user.id, since);
  if (Number(n) >= 3) fail(429, "submission_limit");
  if (
    await tx
      .prepare(
        "SELECT 1 AS found FROM private_member_submissions WHERE author_id=? AND payload_digest=? AND created_at>=? LIMIT 1"
      )
      .get(user.id, digest, since)
  )
    fail(409, "duplicate_submission");
  const r = await tx
    .prepare(
      "INSERT INTO private_member_submissions(id,author_id,request_id,payload_digest,kind,title,city,event_date,summary,status,revision,created_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',1,?) RETURNING *"
    )
    .get(
      randomUUID(),
      user.id,
      key,
      digest,
      data.kind,
      data.title,
      data.city,
      data.eventDate,
      data.summary,
      now.toISOString()
    );
  await audit(tx, user, "submission_created", r.id, null, "pending");
  return answer({ item: item(r) }, 201);
}
const node = (tag, children, attrs = {}) => ({ tag, attrs, children });
async function publishSubmission(tx, user, row, env) {
  // Use the same writer lock and revision mechanism as existing admin editing.
  // Store only the four submitted public fields, never the private account or review record.
  await tx.lock("editorial-snapshot");
  const { pageSlug, sectionKey, sectionKind, entryKind, heading } =
    destinations[row.kind];
  const before = await loadEditor(tx);
  const page = before.manifest.pages.find((p) => p.slug === pageSlug);
  if (!before.revision || !page) fail(409, "publication_page_unavailable");
  let base = before;
  const existing = page.sections.find((s) => s.key === sectionKey);
  if (existing && existing.kind !== sectionKind)
    fail(409, "publication_section_conflict");
  if (!existing) {
    const section = {
      key: sectionKey,
      kind: sectionKind,
      title: heading,
      entries: [
        {
          key: "root",
          kind: "rich-block",
          node: node(
            "section",
            [node("h2", [heading], { className: "section-title" })],
            { className: "container " + sectionKind, id: sectionKey }
          ),
        },
      ],
    };
    base = {
      ...before,
      manifest: mutate(before, {
        type: "section",
        action: "create",
        pageSlug,
        value: section,
      }).manifest,
    };
  }
  const key = row.kind + "-" + row.id;
  const entry = {
    key,
    kind: entryKind,
    title: row.title,
    city: row.city,
    summary: row.summary,
    ...(row.event_date ? { date: row.event_date } : {}),
    // CMS references and ordering expect a node. The renderer reads the typed
    // fields above; never retain a second copy of text an editor may redact.
    node: node("article", [], { id: key, className: "member-event-card" }),
  };
  const changed = mutate(base, {
    type: "entry",
    action: "create",
    pageSlug,
    sectionKey,
    value: entry,
  });
  await publish(
    tx,
    user,
    before,
    plan(before, changed.manifest, before.assets, env),
    "submission_published",
    row.id,
    false
  );
}
async function moderate(tx, user, id, req, data, env) {
  checkKeys(data, ["decision", "confirm"]);
  if (!["reject", "publish"].includes(data.decision) || data.confirm !== true)
    fail(422, "validation");
  await requireModerator(tx, user);
  await tx.lock("member-submission:" + id);
  const row = await tx
    .prepare("SELECT * FROM private_member_submissions WHERE id=?")
    .get(id);
  if (!row) fail(404, "not_found");
  match(req, String(row.revision));
  if (row.status !== "pending") fail(409, "already_reviewed");
  const status = data.decision === "publish" ? "published" : "rejected";
  if (status === "published") {
    await tx.lock("member-review:" + row.author_id);
    approved(await membership(tx, row.author_id));
    await publishSubmission(tx, user, row, env);
  }
  const r = await tx
    .prepare(
      "UPDATE private_member_submissions SET status=?,revision=revision+1,reviewed_at=? WHERE id=? AND status='pending' AND revision=? RETURNING *"
    )
    .get(status, new Date().toISOString(), id, row.revision);
  if (!r) fail(409, "stale_revision");
  await audit(tx, user, "submission_review", id, "pending", status);
  return answer({ item: item(r) });
}
export function createSubmissionRouter({ db, env }) {
  // No schema initialization or DDL; unprovisioned feature returns 503 only on its own routes.
  return async (req, user) => {
    const url = new URL(req.url),
      p = url.pathname,
      admin = p === adminPath || p.startsWith(adminPath + "/");
    try {
      if (!user) fail(401, "login_required");
      if (admin && !isAdminUser(user)) fail(403, "admin_required");
      const owner = req.headers.get("X-Profile-Owner");
      if ((owner !== null || req.method !== "GET") && owner !== user.id)
        fail(409, "account_changed");
      if (
        req.method !== "GET" &&
        req.headers.get("origin") !==
          new URL(env.PUBLIC_ORIGIN || url.origin).origin
      )
        fail(403, "origin_not_allowed");
      if (p === memberPath || p === adminPath) {
        if (req.method === "GET")
          return answer(
            await db.transaction((tx) => list(tx, url, user, admin))
          );
        if (!admin && req.method === "POST") {
          const v = await json(req);
          return await db.transaction((tx) => submit(tx, user, v));
        }
        fail(405, "method_not_allowed");
      }
      if (admin && p.startsWith(adminPath + "/")) {
        const rest = p.slice(adminPath.length + 1).split("/");
        if (
          rest.length === 2 &&
          idPattern.test(rest[0]) &&
          rest[1] === "review"
        ) {
          if (req.method !== "POST") fail(405, "method_not_allowed");
          const v = await json(req);
          return await db.transaction((tx) =>
            moderate(tx, user, rest[0], req, v, env)
          );
        }
      }
      fail(404, "not_found");
    } catch (e) {
      if (e instanceof AdminError)
        return answer({ error: e.code, ...e.detail }, e.status);
      return answer({ error: "submissions_unavailable" }, 503);
    }
  };
}
