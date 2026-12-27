-- Explicit migration only. Existing profiles are private; no backfill or publication.
CREATE TABLE IF NOT EXISTS private_member_profile_preferences (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES auth_users(id),
  revision INTEGER NOT NULL CHECK(revision>0),
  avatar_preset TEXT NOT NULL CHECK(avatar_preset IN (
    'cloud-cat-01','cloud-cat-02','cloud-cat-03','cloud-cat-04','cloud-cat-05','cloud-cat-06',
    'cloud-cat-07','cloud-cat-08','cloud-cat-09','cloud-cat-10','cloud-cat-11','cloud-cat-12')),
  visibility_json TEXT NOT NULL,
  public_id TEXT UNIQUE,
  publication_review_revision INTEGER,
  updated_at TEXT NOT NULL,
  CHECK ((public_id IS NULL AND publication_review_revision IS NULL)
      OR (public_id IS NOT NULL AND publication_review_revision IS NOT NULL AND publication_review_revision > 0))
);
