import { audit, fail, match } from "./store.mjs";
const validStatus = ["pending", "approved", "rejected"];
function member(row) {
  const completed = row.completed_at !== null;
  const raw = JSON.parse(row.draft_json);
  // In-progress private drafts remain owner-only. Admins see status/nickname,
  // and receive contact/introduction only when the user has submitted.
  const profile = completed
    ? { ...raw }
    : {
        nickname: raw.nickname || "",
        contactType: "",
        contactValue: "",
        hometown: "",
        roles: [],
        school: "",
        otherRole: "",
        introduction: "",
      };
  return {
    id: row.id,
    ...(row.display_name ? { displayName: row.display_name } : {}),
    ...(row.role === "admin" ? { admin: true } : {}),
    profile: { ...profile, completed, revision: row.profile_revision },
    status: completed ? row.status || "pending" : "incomplete",
    reviewRevision: row.review_revision ?? 0,
    ...(row.reviewed_at ? { reviewedAt: row.reviewed_at } : {}),
  };
}
const select = `
 SELECT u.id,u.display_name,u.role,p.draft_json,p.completed_at,p.revision AS profile_revision,
 r.status,r.revision AS review_revision,r.reviewed_at
 FROM private_member_profiles p JOIN auth_users u ON u.id=p.user_id
 LEFT JOIN admin_member_reviews r ON r.user_id=u.id
`;
export async function listMembers(db, url) {
  const limit = Number(url.searchParams.get("limit") ?? 50),
    offset = Number(url.searchParams.get("offset") ?? 0);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 1000000
  )
    fail(422, "validation");
  const status = url.searchParams.get("status");
  if (status && !["incomplete", ...validStatus].includes(status))
    fail(422, "validation");
  const query = (url.searchParams.get("query") ?? "").trim().toLowerCase();
  if (query.length > 100) fail(422, "validation");
  const rows = await db
    .prepare(select + " ORDER BY p.updated_at DESC,u.id ASC")
    .all();
  const candidates = rows.map(member).filter(
    (m) =>
      (!status || m.status === status) &&
      (!query ||
        [m.profile.nickname, m.profile.hometown].some((v) =>
          String(v || "")
            .toLowerCase()
            .includes(query)
        ))
  );
  return {
    members: candidates.slice(offset, offset + limit),
    total: candidates.length,
    limit,
    offset,
  };
}
async function findMember(db, id) {
  const r = await db.prepare(select + " WHERE u.id=?").get(id);
  if (!r) fail(404, "not_found");
  return member(r);
}
export function getMember(db, id) {
  return findMember(db, id);
}
export async function reviewMember(db, user, id, request, input) {
  if (
    !input ||
    !validStatus.includes(input.status) ||
    input.confirm !== true ||
    Object.keys(input).some((k) => !["status", "confirm"].includes(k))
  )
    fail(422, "validation");
  return db.transaction(async (tx) => {
    await tx.lock("member-review:" + id);
    const current = await findMember(tx, id);
    if (!current.profile.completed) fail(409, "incomplete_profile");
    match(request, String(current.reviewRevision));
    if (current.status !== input.status) {
      const now = new Date().toISOString();
      await tx
        .prepare(
          `INSERT INTO admin_member_reviews(user_id,status,revision,reviewed_by,reviewed_at)
       VALUES(?,?,1,?,?) ON CONFLICT(user_id) DO UPDATE SET status=excluded.status,revision=admin_member_reviews.revision+1,reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at`
        )
        .run(id, input.status, user.id, now);
      await audit(
        tx,
        user,
        "member_review",
        id,
        String(current.reviewRevision),
        String(current.reviewRevision + 1),
        { from: current.status, to: input.status }
      );
    }
    return findMember(tx, id);
  });
}
