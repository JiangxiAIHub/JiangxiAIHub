// Only public editorial fields; never session, profile, submission or audit tables.
// Each SELECT, including its scalar aggregates, sees one committed DB snapshot.
// The writer still updates content + revision atomically under its writer lock.
const tables = [
  [
    "pageRows",
    "editorial_pages",
    "slug position title description attrs_json",
    "position",
  ],
  [
    "sectionRows",
    "editorial_sections",
    "page_slug section_key position kind title attrs_json",
    "page_slug position",
  ],
  [
    "entryRows",
    "editorial_entries",
    "page_slug section_key entry_key position kind title category source_date attrs_json",
    "page_slug section_key position",
  ],
  [
    "assetRecords",
    "editorial_assets",
    "local_path sha256 size_bytes mime storage_file_id public_url",
    "local_path",
  ],
];

function statement(postgres) {
  const lists = tables.map(([key, table, fields, sort]) => {
    const cols = fields.split(" "),
      order = sort.split(" ").join(",");
    const sub =
      "(SELECT " +
      cols.join(",") +
      " FROM " +
      table +
      (postgres ? "" : " ORDER BY " + order) +
      ") r";
    const aggregate = postgres
      ? "COALESCE(json_agg(r ORDER BY " + order + "), '[]'::json)"
      : "json_group_array(json_object(" +
        cols.map((c) => "'" + c + "', " + c).join(",") +
        "))";
    return (
      "CASE WHEN changed THEN (SELECT " +
      aggregate +
      " FROM " +
      sub +
      ') END AS "' +
      key +
      '"'
    );
  });
  return (
    "WITH current_snapshot AS (SELECT revision, revision <> ? AS changed " +
    "FROM editorial_revision WHERE singleton=1) SELECT revision," +
    lists.join(",") +
    " FROM current_snapshot"
  );
}
const sqlite = statement(false),
  pg = statement(true);

export async function readPublicSnapshot(db, previous, materialize) {
  const row = await db
    .prepare(db.dialect === "postgres" ? pg : sqlite)
    .get(previous?.revision ?? "");
  if (!row) return null;
  if (previous && previous.revision === row.revision) return previous;
  const rows = {};
  for (const [key] of tables)
    rows[key] = typeof row[key] === "string" ? JSON.parse(row[key]) : row[key];
  return materialize(rows, row.revision);
}
