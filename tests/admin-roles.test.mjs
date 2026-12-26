import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../apps/api/src/db.mjs";
import { authStore } from "../apps/api/src/auth/store.mjs";
import {
  setRoleByEmail,
  listAdmins,
  isAdminUser,
} from "../apps/api/src/auth/roles.mjs";

test("existing databases gain auth_users.role (default member) without data loss; migration is idempotent", async (t) => {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  await db.exec(
    "CREATE TABLE auth_users (id TEXT PRIMARY KEY, email TEXT UNIQUE, display_name TEXT)"
  );
  await db
    .prepare("INSERT INTO auth_users VALUES (?,?,?)")
    .run("old", "old@example.invalid", "旧用户");
  await authStore(db).ready;
  await authStore(db).ready;
  const row = await db
    .prepare("SELECT id,email,role FROM auth_users WHERE id='old'")
    .get();
  assert.deepEqual(
    { ...row },
    {
      id: "old",
      email: "old@example.invalid",
      role: "member",
    }
  );
  await assert.rejects(() =>
    db.prepare("UPDATE auth_users SET role='owner' WHERE id='old'").run()
  );
});

test("operator provisioning appoints the first admin before first sign-in; the login keeps the role", async (t) => {
  const db = await openDatabase({ DATABASE_PATH: ":memory:" });
  t.after(() => db.close());
  const store = authStore(db);
  await store.ready;
  await assert.rejects(() =>
    setRoleByEmail(db, "new@example.invalid", "admin")
  );
  const made = await setRoleByEmail(db, " New@Example.invalid ", "admin", {
    provision: true,
  });
  assert.equal(made.email, "new@example.invalid");
  // Later email sign-in reuses the provisioned account (and its role).
  const id = await db.transaction((tx) =>
    store.emailUser(tx, "new@example.invalid")
  );
  assert.equal(id, made.id);
  const token = await db.transaction((tx) => store.session(tx, id, null, 1));
  const user = await store.readUser(token, 2);
  assert.equal(user.role, "admin");
  assert.ok(isAdminUser(user));
  assert.deepEqual(
    (await listAdmins(db)).map((a) => a.email),
    ["new@example.invalid"]
  );
  await assert.rejects(
    () => setRoleByEmail(db, "new@example.invalid", "member"),
    /last_admin/
  );
});
