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
        await tx.exec(
          await readFile(
            new URL(
              "../apps/api/src/profile/preferences-v1.sql",
              import.meta.url
            ),
            "utf8"
          )
        );
      }
      await tx
        .prepare(
          "SELECT user_id,revision,avatar_preset,visibility_json,public_id,publication_review_revision,updated_at FROM private_member_profile_preferences LIMIT 0"
        )
        .all();
      await tx
        .prepare(
          "SELECT id,author_id,request_id,payload_digest,kind,title,city,event_date,summary,status,revision,created_at,reviewed_at FROM private_member_submissions LIMIT 0"
        )
        .all();
      for (const name of [
        "member_submission_owner_time",
        "member_submission_queue",
      ]) {
        const found =
          db.dialect === "postgres"
            ? await tx
                .prepare(
                  "SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND tablename='private_member_submissions' AND indexname=?"
                )
                .get(name)
            : await tx
                .prepare(
                  "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='private_member_submissions' AND name=?"
                )
                .get(name);
        if (!found) throw new Error("Required queue index missing");
      }
    });
    console.log("Member workspace schema ready.");
  } catch {
    console.error(
      "Member workspace schema unavailable; no row contents or connection details logged."
    );
    process.exitCode = 1;
  } finally {
    await db?.close();
  }
}
