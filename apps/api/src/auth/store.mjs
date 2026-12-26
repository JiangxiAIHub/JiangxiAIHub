import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ensureRoleColumn } from "./roles.mjs";

export const randomToken = () => randomBytes(32).toString("base64url");
export const digest = (value) =>
  createHash("sha256").update(value).digest("base64url");
export const SESSION_SECONDS = 14 * 24 * 60 * 60;

export function authStore(db, { initializeSchema = true } = {}) {
  const ready = initializeSchema ? db
    .exec(
      `
    CREATE TABLE IF NOT EXISTS auth_users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE, display_name TEXT
    );
    CREATE TABLE IF NOT EXISTS auth_d1v_identities (
      subject TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES auth_users(id)
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      key_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES auth_users(id), expires BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_session_expiry ON auth_sessions(expires);
    CREATE TABLE IF NOT EXISTS auth_flows (
      key_hash TEXT PRIMARY KEY, state TEXT NOT NULL, nonce TEXT NOT NULL, verifier TEXT NOT NULL,
      return_to TEXT NOT NULL, expires BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_flow_expiry ON auth_flows(expires);
    CREATE TABLE IF NOT EXISTS auth_email_codes (
      address_hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, code_mac TEXT NOT NULL,
      expires BIGINT NOT NULL, attempts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_code_expiry ON auth_email_codes(expires);
    CREATE TABLE IF NOT EXISTS auth_limits (
      bucket TEXT PRIMARY KEY, uses INTEGER NOT NULL, expires BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_limit_expiry ON auth_limits(expires);
  `
    )
    .then(() => ensureRoleColumn(db)) : Promise.resolve();
  async function prune(now) {
    for (const table of [
      "auth_sessions",
      "auth_flows",
      "auth_email_codes",
      "auth_limits",
    ]) {
      await db.prepare("DELETE FROM " + table + " WHERE expires <= ?").run(now);
    }
  }
  // Atomic upsert: row locking and the limit condition work across API processes.
  async function take(tx, bucket, limit, period, now) {
    const row = await tx
      .prepare(
        `
      INSERT INTO auth_limits(bucket,uses,expires) VALUES (?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET
        uses=CASE WHEN auth_limits.expires<=? THEN 1 ELSE auth_limits.uses+1 END,
        expires=CASE WHEN auth_limits.expires<=? THEN excluded.expires ELSE auth_limits.expires END
      WHERE auth_limits.expires<=? OR auth_limits.uses<?
      RETURNING uses
    `
      )
      .get(bucket, now + period, now, now, now, limit);
    return Boolean(row);
  }
  async function emailUser(tx, email, name = null) {
    const row = await tx
      .prepare(
        `
      INSERT INTO auth_users(id,email,display_name) VALUES (?,?,?)
      ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id
    `
      )
      .get(randomUUID(), email, name);
    return row.id;
  }
  async function d1vUser(tx, { sub, email, verified, name }) {
    const found = await tx
      .prepare("SELECT user_id FROM auth_d1v_identities WHERE subject=?")
      .get(sub);
    if (found) return found.user_id;
    if (
      !verified &&
      email &&
      (await tx.prepare("SELECT id FROM auth_users WHERE email=?").get(email))
    )
      throw new Error("Identity conflict");
    // Unverified emails are never linked or stored, even if present in the ID token.
    const id = await emailUser(tx, verified ? email : null, name);
    // UNIQUE(user_id) also prevents a second d1v subject from taking over an existing link.
    await tx
      .prepare("INSERT INTO auth_d1v_identities VALUES (?,?)")
      .run(sub, id);
    return id;
  }
  async function revoke(tx, token) {
    if (token)
      await tx
        .prepare("DELETE FROM auth_sessions WHERE key_hash=?")
        .run(digest(token));
  }
  async function session(tx, id, oldToken, now) {
    await revoke(tx, oldToken);
    const token = randomToken();
    await tx
      .prepare("INSERT INTO auth_sessions VALUES (?,?,?)")
      .run(digest(token), id, now + SESSION_SECONDS);
    return token;
  }
  async function readUser(token, now) {
    await ready;
    if (!token) return null;
    const row = await db
      .prepare(
        `
      SELECT u.id, u.display_name, u.email, u.role FROM auth_sessions s
      JOIN auth_users u ON u.id=s.user_id WHERE s.key_hash=? AND s.expires>?
    `
      )
      .get(digest(token), now);
    return row
      ? {
          id: row.id,
          ...(row.email ? { email: row.email } : {}),
          ...(row.display_name ? { displayName: row.display_name } : {}),
          role: row.role === "admin" ? "admin" : "member",
        }
      : null;
  }
  return {
    db,
    ready,
    take,
    prune,
    emailUser,
    d1vUser,
    session,
    revoke,
    readUser,
  };
}
