// Explicit operator action, not imported by the API or Worker. Never print connection data.
import { readFile, stat } from "node:fs/promises";
import { openDatabase } from "../apps/api/src/db.mjs";
const args = process.argv.slice(2);
if (
  !["--apply", "--check"].includes(args[0]) ||
  args.slice(1).some((a) => a !== "--allow-remote-db")
) {
  console.error(
    "Usage: node scripts/member-submissions-migrate.mjs --check|--apply [--allow-remote-db]"
  );
  process.exitCode = 2;
} else if (process.env.DATABASE_URL && !args.includes("--allow-remote-db")) {
  console.error("Refusing remote connection without --allow-remote-db.");
  process.exitCode = 2;
} else if (!process.env.DATABASE_URL && !process.env.DATABASE_PATH) {
  console.error(
    "Select the target explicitly with DATABASE_PATH or DATABASE_URL."
  );
  process.exitCode = 2;
} else {
  let db;
  try {
    if (
      !process.env.DATABASE_URL &&
      !(await stat(process.env.DATABASE_PATH)).isFile()
    )
      throw new Error("Existing database file required");
    db = await openDatabase(process.env);
    await db.transaction(async (tx) => {
      if (args[0] === "--apply") {
        await tx.lock("schema:member-submissions-v1");
        // Refuse to initialize a blank or unrelated database.
        for (const table of [
          "auth_users",
          "private_member_profiles",
          "admin_member_reviews",
          "admin_audit",
          "editorial_revision",
        ])
          await tx.prepare("SELECT 1 FROM " + table + " LIMIT 0").all();
        await tx.exec(
          await readFile(
            new URL("../apps/api/src/submissions/schema.sql", import.meta.url),
            "utf8"
          )
        );
      }
      await tx
        .prepare(
          "SELECT id,author_id,request_id,payload_digest,kind,title,city,event_date,summary,status,revision,created_at,reviewed_at FROM private_member_submissions LIMIT 0"
        )
        .all();
    });
    console.log("Member submissions schema ready.");
  } catch {
    console.error(
      "Member submissions schema unavailable; no row contents or connection details logged."
    );
    process.exitCode = 1;
  } finally {
    await db?.close();
  }
}
