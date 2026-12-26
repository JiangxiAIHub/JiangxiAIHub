// Operator tool: manage the database administrator role (auth_users.role).
// Used to appoint the first administrator; afterwards admins manage each other
// in the console (成员管理 → 管理员权限). No deployment variable grants admin.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../apps/api/src/db.mjs";
import { authStore } from "../apps/api/src/auth/store.mjs";
import { listAdmins, setRoleByEmail } from "../apps/api/src/auth/roles.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const usage =
  "Usage: node scripts/admin-role.mjs list|grant|revoke [email] [--allow-remote-db]";
const args = process.argv.slice(2);
const allowRemote = args.includes("--allow-remote-db");
const [command, email] = args.filter((a) => a !== "--allow-remote-db");
if (
  !["list", "grant", "revoke"].includes(command) ||
  (command === "list") !== (email === undefined)
) {
  console.error(usage);
  process.exit(2);
}
let db;
try {
  const envPath = join(rootDir, ".env");
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  if (process.env.DATABASE_URL && !allowRemote)
    throw new Error("Explicit remote DB approval flag required");
  db = await openDatabase(process.env);
  await authStore(db).ready;
  if (command !== "list") {
    const result = await db.transaction(async (tx) => {
      await tx.lock("admin-roles");
      return setRoleByEmail(
        tx,
        email,
        command === "grant" ? "admin" : "member",
        {
          provision: command === "grant",
        }
      );
    });
    console.log(
      result
        ? `${result.changed ? "Updated" : "Unchanged"}: ${result.email} → ${result.role}`
        : "No such account; nothing to revoke."
    );
  }
  const admins = await listAdmins(db);
  console.log(
    `Administrators (${admins.length}): ` +
      (admins.map((a) => a.email).join(", ") || "none")
  );
} catch (err) {
  console.error("Admin role change stopped: " + (err.code || err.message));
  process.exitCode = 1;
} finally {
  await db?.close();
}
