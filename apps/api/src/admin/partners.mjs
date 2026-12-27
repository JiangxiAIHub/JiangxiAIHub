import { createHash } from "node:crypto";
import { audit, fail, loadEditor, match } from "./store.mjs";
import { contentRevision } from "../content/index.mjs";
import {
  appendD1VToRosters,
  rosterTargets,
} from "../content/partner-rosters.mjs";

const migration = "partner-rosters-d1v-v1";
// Caller enforces admin, owner, origin, and holds the shared editorial transaction lock.
export async function migratePartners(tx, user, request, input, commit) {
  const allowed = commit ? ["confirm", "previewDigest"] : [];
  if (Object.keys(input).some((k) => !allowed.includes(k)))
    fail(422, "validation");
  const current = await loadEditor(tx);
  match(request, current.revision);
  if (!current.revision)
    fail(409, "uninitialized_content", { message: "请先初始化内容数据库。" });
  if (contentRevision(current.manifest, current.assets) !== current.revision)
    fail(409, "partner_roster_conflict", {
      message: "数据库内容与其版本不一致，未修改。",
    });
  const patch = appendD1VToRosters(current.manifest);
  if (patch.conflicts)
    fail(409, "partner_roster_conflict", {
      message: "伙伴名单缺失、结构已改变或已有不一致的 D1V 条目；未修改。",
      paths: patch.conflicts,
    });
  const next = contentRevision(patch.manifest, current.assets);
  const previewDigest = createHash("sha256")
    .update(JSON.stringify([migration, current.revision, next, patch.targets]))
    .digest("hex");
  const result = {
    revision: current.revision,
    previewDigest,
    targets: patch.targets,
    unchanged: next === current.revision,
  };
  if (!commit) return result;
  if (input.confirm !== true || input.previewDigest !== previewDigest)
    fail(409, "import_confirmation_required");
  if (result.unchanged) return result;
  for (const [i, [page, section, key]] of rosterTargets.entries()) {
    if (patch.targets[i].change !== "append") continue;
    const entry = patch.manifest.pages
      .find((p) => p.slug === page)
      .sections.find((s) => s.key === section)
      .entries.find((e) => e.key === key);
    const row = await tx
      .prepare(
        "SELECT attrs_json FROM editorial_entries WHERE page_slug=? AND section_key=? AND entry_key=?"
      )
      .get(page, section, key);
    if (!row) fail(409, "stale_revision");
    const attrs = JSON.parse(row.attrs_json);
    const originalNode = current.manifest.pages
      .find((p) => p.slug === page)
      .sections.find((s) => s.key === section)
      .entries.find((e) => e.key === key).node;
    if (JSON.stringify(attrs.node) !== JSON.stringify(originalNode))
      fail(409, "stale_revision");
    attrs.node = entry.node;
    const changed = await tx
      .prepare(
        "UPDATE editorial_entries SET attrs_json=? WHERE page_slug=? AND section_key=? AND entry_key=? AND attrs_json=?"
      )
      .run(JSON.stringify(attrs), page, section, key, row.attrs_json);
    if (changed.changes !== 1) fail(409, "stale_revision");
  }
  const changed = await tx
    .prepare(
      "UPDATE editorial_revision SET revision=?, imported_at=? WHERE singleton=1 AND revision=?"
    )
    .run(next, new Date().toISOString(), current.revision);
  if (changed.changes !== 1) fail(409, "stale_revision");
  await audit(
    tx,
    user,
    "partner_rosters_append",
    migration,
    current.revision,
    next,
    { targets: patch.targets }
  );
  return { ...result, revision: next };
}
