-- Explicit, additive operator migration. Never run by an HTTP request or cold start.
CREATE TABLE IF NOT EXISTS private_member_submissions (
  id TEXT PRIMARY KEY NOT NULL,
  author_id TEXT NOT NULL REFERENCES auth_users(id),
  request_id TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('event','collaboration')),
  title TEXT NOT NULL,
  city TEXT NOT NULL,
  event_date TEXT,
  summary TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','published','rejected')),
  revision INTEGER NOT NULL CHECK(revision > 0),
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  CHECK ((kind='event' AND event_date IS NOT NULL) OR (kind='collaboration' AND event_date IS NULL)),
  UNIQUE(author_id,request_id)
);
CREATE INDEX IF NOT EXISTS member_submission_owner_time ON private_member_submissions(author_id,created_at,id);
CREATE INDEX IF NOT EXISTS member_submission_queue ON private_member_submissions(status,created_at,id);
