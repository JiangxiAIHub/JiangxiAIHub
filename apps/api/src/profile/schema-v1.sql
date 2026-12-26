-- Startup migration. Intentionally not joined to, or materialized into, the public directory.
CREATE TABLE IF NOT EXISTS private_member_profiles (
  user_id TEXT PRIMARY KEY NOT NULL,
  draft_json TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  completed_at TEXT,
  updated_at TEXT NOT NULL
);
