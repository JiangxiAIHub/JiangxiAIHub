// Administrator identity lives in the database (auth_users.role), not in
// deployment variables. Only a verified email account can hold the admin role.
import { randomUUID } from "node:crypto";

export const ROLES = ["member", "admin"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normalizeEmail = (v) =>
  String(v || "")
    .trim()
    .toLowerCase();

export class RoleError extends Error {
  constructor(code, status = 422) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

// Idempotent, safe to run concurrently from several cold starts.
export async function ensureRoleColumn(db) {
  if (db.dialect === "postgres") {
    try {
      await db.exec(
        "ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin'))"
      );
    } catch (err) {
      // A concurrent instance may have added it between the check and the DDL.
      const row = await db
        .prepare(
          "SELECT 1 AS ok FROM information_schema.columns WHERE table_name='auth_users' AND column_name='role'"
        )
        .get();
      if (!row) throw err;
    }
  } else {
    const columns = await db.prepare("PRAGMA table_info(auth_users)").all();
    if (!columns.some((c) => c.name === "role"))
      await db.exec(
        "ALTER TABLE auth_users ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin'))"
      );
  }
  await db.exec(
    "CREATE INDEX IF NOT EXISTS auth_users_role ON auth_users(role)"
  );
}

export const isAdminUser = (user) =>
  !!user?.id &&
  user.role === "admin" &&
  typeof user.email === "string" &&
  EMAIL.test(user.email);

export async function listAdmins(db) {
  const rows = await db
    .prepare(
      "SELECT id,email,display_name FROM auth_users WHERE role='admin' AND email IS NOT NULL ORDER BY email"
    )
    .all();
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    ...(r.display_name ? { displayName: r.display_name } : {}),
  }));
}

/**
 * Grant or revoke the admin role by verified email.
 * provision=true (operator CLI only) creates the email account ahead of the
 * person's first sign-in; the web console only changes existing accounts.
 */
export async function setRoleByEmail(
  tx,
  email,
  role,
  { provision = false } = {}
) {
  const address = normalizeEmail(email);
  if (!EMAIL.test(address) || address.length > 254)
    throw new RoleError("invalid_email");
  if (!ROLES.includes(role)) throw new RoleError("invalid_role");
  let row = await tx
    .prepare("SELECT id,email,role FROM auth_users WHERE email=?")
    .get(address);
  if (!row) {
    if (!provision) throw new RoleError("user_not_found", 404);
    if (role !== "admin") return null;
    row = await tx
      .prepare(
        "INSERT INTO auth_users(id,email,display_name,role) VALUES (?,?,NULL,'admin') RETURNING id,email,role"
      )
      .get(randomUUID(), address);
    return { id: row.id, email: row.email, role: "admin", changed: true };
  }
  if (row.role === role)
    return { id: row.id, email: row.email, role, changed: false };
  if (role !== "admin") await assertNotLastAdmin(tx, row.id);
  await tx.prepare("UPDATE auth_users SET role=? WHERE id=?").run(role, row.id);
  return { id: row.id, email: row.email, role, changed: true };
}

export async function setRoleById(tx, id, role) {
  if (!ROLES.includes(role)) throw new RoleError("invalid_role");
  const row = await tx
    .prepare("SELECT id,email,role FROM auth_users WHERE id=?")
    .get(id);
  if (!row) throw new RoleError("user_not_found", 404);
  if (role === "admin" && !row.email)
    throw new RoleError("verified_email_required", 409);
  if (row.role === role)
    return { id: row.id, email: row.email, role, changed: false };
  if (role !== "admin") await assertNotLastAdmin(tx, row.id);
  await tx.prepare("UPDATE auth_users SET role=? WHERE id=?").run(role, row.id);
  return { id: row.id, email: row.email, role, changed: true };
}

async function assertNotLastAdmin(tx, id) {
  const row = await tx
    .prepare(
      "SELECT COUNT(*) AS n FROM auth_users WHERE role='admin' AND email IS NOT NULL AND id<>?"
    )
    .get(id);
  if (Number(row?.n ?? 0) < 1) throw new RoleError("last_admin", 409);
}
