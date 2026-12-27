import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { randomToken } from "./store.mjs";
import { renderLoginCodeEmail } from "./email-template.mjs";

const CODE_TTL_MINUTES = 10;

export function normalizeEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  // Accept a single mailbox only: never display names, lists or headers.
  const at = email.lastIndexOf("@");
  if (
    email.length > 254 ||
    at < 1 ||
    at > 64 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)
  )
    return null;
  if (
    email.startsWith(".") ||
    email[at - 1] === "." ||
    email.slice(0, at).includes("..")
  )
    return null;
  if (
    !email
      .slice(at + 1)
      .split(".")
      .every(
        (label) =>
          label.length <= 63 && !label.startsWith("-") && !label.endsWith("-")
      )
  )
    return null;
  return email;
}

export function emailAuth({ env, store, fetchImpl }) {
  const { db, take } = store;
  const enabled = Boolean(
    env.RESEND_FROM_EMAIL &&
      env.RESEND_API_KEY &&
      Buffer.byteLength(env.AUTH_SECRET || "") >= 32
  );
  const mac = (...fields) =>
    createHmac("sha256", env.AUTH_SECRET)
      .update(JSON.stringify(fields))
      .digest("hex");
  async function request(email, now) {
    const address = mac("address", email);
    const challenge = randomToken();
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const limited = new Error("Rate limited");
    try {
      await db.transaction(async (tx) => {
        // Denied requests do not consume the other windows or create disposable buckets.
        if (
          !(await take(tx, "email:global", 120, 900, now)) ||
          !(await take(tx, "email:min:" + address, 1, 60, now)) ||
          !(await take(tx, "email:hour:" + address, 5, 3600, now))
        )
          throw limited;
        await tx
          .prepare(
            `
          INSERT INTO auth_email_codes VALUES (?,?,?,?,0)
          ON CONFLICT(address_hash) DO UPDATE SET challenge=excluded.challenge, code_mac=excluded.code_mac,
            expires=excluded.expires, attempts=0
        `
          )
          .run(
            address,
            challenge,
            mac("code", address, challenge, code),
            now + CODE_TTL_MINUTES * 60
          );
      });
    } catch (error) {
      if (error === limited) return "limited";
      throw error;
    }
    try {
      const result = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: "Bearer " + env.RESEND_API_KEY,
          "Content-Type": "application/json",
          "Idempotency-Key": challenge,
        },
        body: JSON.stringify({
          from: env.RESEND_FROM_EMAIL,
          to: [email],
          subject: "江西 AI 社区登录验证码",
          ...renderLoginCodeEmail(code, CODE_TTL_MINUTES),
        }),
      });
      if (!result.ok) throw new Error("Delivery unavailable");
    } catch {
      await db
        .prepare(
          "DELETE FROM auth_email_codes WHERE address_hash=? AND challenge=?"
        )
        .run(address, challenge);
      return "unavailable";
    }
    return "accepted";
  }
  async function verify(email, code, oldSession, now) {
    const address = mac("address", email);
    return db.transaction(async (tx) => {
      // Claim an attempt before comparison. This locks the row across processes:
      // after a successful consumer commits, a concurrent replay cannot claim it.
      const row = await tx
        .prepare(
          `
        UPDATE auth_email_codes SET attempts=attempts+1
        WHERE address_hash=? AND expires>? AND attempts<5 RETURNING challenge,code_mac,attempts
      `
        )
        .get(address, now);
      if (!row) return null;
      const valid = timingSafeEqual(
        Buffer.from(row.code_mac, "hex"),
        Buffer.from(mac("code", address, row.challenge, code), "hex")
      );
      if (valid || row.attempts >= 5)
        await tx
          .prepare("DELETE FROM auth_email_codes WHERE address_hash=?")
          .run(address);
      if (!valid) return null;
      return store.session(
        tx,
        await store.emailUser(tx, email),
        oldSession,
        now
      );
    });
  }
  return { enabled, request, verify };
}
