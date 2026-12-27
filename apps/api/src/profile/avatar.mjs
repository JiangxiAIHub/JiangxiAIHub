import { createHmac } from "node:crypto";
export const avatarPresets = Object.freeze(
  Array.from(
    { length: 12 },
    (_, i) => "cloud-cat-" + String(i + 1).padStart(2, "0")
  )
);
export const defaultAvatar = (id, env) => {
  // This small keyed mapping exposes only one of 12 fixed assets, never user ID,
  // email, HMAC, or a persistent public identifier derived from account details.
  if (typeof env.AUTH_SECRET !== "string" || env.AUTH_SECRET.length < 16)
    return avatarPresets[0];
  return avatarPresets[
    createHmac("sha256", env.AUTH_SECRET)
      .update("member-avatar-v1:" + id)
      .digest()
      .readUInt32BE(0) % avatarPresets.length
  ];
};
export async function legacyAvatar(db, id, env) {
  // Called outside existing onboarding transactions. Before the explicit migration
  // the old application still works with only a safe built-in default.
  try {
    const row = await db
      .prepare(
        "SELECT avatar_preset FROM private_member_profile_preferences WHERE user_id=?"
      )
      .get(id);
    if (avatarPresets.includes(row?.avatar_preset)) return row.avatar_preset;
  } catch {}
  return defaultAvatar(id, env);
}
