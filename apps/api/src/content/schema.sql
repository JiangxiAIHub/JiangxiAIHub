-- Editorial data is deliberately isolated from private member/auth tables.
-- Only the explicit repository seed command writes these tables.
CREATE TABLE IF NOT EXISTS editorial_revision (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  revision TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS editorial_pages (
  slug TEXT PRIMARY KEY NOT NULL,
  position INTEGER NOT NULL UNIQUE CHECK (position >= 0),
  title TEXT NOT NULL,
  description TEXT,
  attrs_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS editorial_sections (
  page_slug TEXT NOT NULL REFERENCES editorial_pages(slug),
  section_key TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  kind TEXT NOT NULL,
  title TEXT,
  attrs_json TEXT NOT NULL,
  PRIMARY KEY (page_slug,section_key),
  UNIQUE (page_slug,position)
);
CREATE TABLE IF NOT EXISTS editorial_entries (
  page_slug TEXT NOT NULL,
  section_key TEXT NOT NULL,
  entry_key TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  kind TEXT NOT NULL,
  title TEXT,
  category TEXT,
  source_date TEXT,
  related_page_slug TEXT REFERENCES editorial_pages(slug),
  attrs_json TEXT NOT NULL,
  PRIMARY KEY (page_slug,section_key,entry_key),
  UNIQUE (page_slug,section_key,position),
  FOREIGN KEY (page_slug,section_key) REFERENCES editorial_sections(page_slug,section_key)
);
CREATE INDEX IF NOT EXISTS editorial_entry_kind_category_date
  ON editorial_entries(kind,category,source_date);
CREATE TABLE IF NOT EXISTS editorial_assets (
  local_path TEXT PRIMARY KEY NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
  mime TEXT NOT NULL,
  storage_file_id TEXT,
  public_url TEXT,
  CHECK ((storage_file_id IS NULL AND public_url IS NULL) OR
         (storage_file_id IS NOT NULL AND public_url IS NOT NULL))
);
