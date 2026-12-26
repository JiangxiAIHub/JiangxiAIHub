import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// This is a fixed, reviewed patch, never supplied by a client. It stores only
// old digests, not a second copy of the old site or a new source of truth.
const migration = JSON.parse(readFileSync(new URL("../../content/migrations/community-hub-v2.json", import.meta.url), "utf8"));
export const upgradeId = migration.id;
const missing = Symbol("absent");
const canonical = value => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value !== null && typeof value === "object" ? "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}"
  : JSON.stringify(value);
export const fingerprint = value => createHash("sha256").update(canonical(value)).digest("hex");
function keyFor(parent, token) {
  if (parent === null || typeof parent !== "object") return missing;
  if (typeof token !== "object") return token;
  if (!Array.isArray(parent)) return missing;
  const index = parent.findIndex(child => child?.[token.by] === token.id);
  return index === -1 ? missing : index;
}
const label = path => path.map(t => typeof t === "object" ? t.by + "=" + t.id : String(t)).join("/");
const reserved = /莫西|(?:^|\/)moxi-avatar\.webp|(?:^|\/)wechat-qr\.webp|(?:^|\/)gallery-(?:01-nc2|03-ncshort|05-newyear-gz|06-ganke1|07-newyear-nl|13-opc-meet|14-openclaw)\.webp/i;
function findUnmoved(value, path, conflicts) {
  if (typeof value === "string" && reserved.test(value)) conflicts.push(label(path));
  else if (value && typeof value === "object") for (const [k,v] of Object.entries(value)) findUnmoved(v,[...path,k],conflicts);
}

// All-or-nothing, three-way merge: unchanged original -> apply; already new
// -> skip; edited/deleted parent or edited target -> explicit conflict.
// Keyed collections resolve by identity, not position, preserving rearrangements.
export function applyCommunityUpgrade(manifest, operations = migration.operations) {
  const result = structuredClone(manifest), conflicts = [];
  let changed = 0;
  for (const op of operations) {
    let parent = result;
    for (const token of op.path.slice(0,-1)) {
      const key = keyFor(parent,token);
      if (key === missing || !Object.hasOwn(parent,key)) { parent = missing; break; }
      parent = parent[key];
    }
    if (parent === missing || !parent || typeof parent !== "object") {
      conflicts.push(label(op.path)); continue;
    }
    const token = op.path.at(-1), key = keyFor(parent,token);
    const absent = key === missing || !Object.hasOwn(parent,key);
    if (op.orderBy) {
      const rows = absent ? undefined : parent[key];
      if (!Array.isArray(rows)) { conflicts.push(label(op.path)); continue; }
      // Do not move administrator-added records; reorder only the fixed keys
      // within the slots they occupy, and refuse conflicting editorial order.
      const ids = new Set(op.keys);
      const known = rows.filter(row => ids.has(row[op.orderBy]));
      const order = fingerprint(known.map(row => row[op.orderBy]));
      if (order === op.after) continue;
      if (order !== op.before) { conflicts.push(label(op.path)); continue; }
      const indexed = new Map(known.map(row => [row[op.orderBy], row]));
      let i = 0;
      parent[key] = rows.map(row => ids.has(row[op.orderBy]) ? indexed.get(op.keys[i++]) : row);
      changed++; continue;
    }
    const actual = absent ? null : fingerprint(parent[key]);
    if (actual === op.after) continue;
    if (actual !== op.before) { conflicts.push(label(op.path)); continue; }
    if (op.after === null) {
      if (Array.isArray(parent)) parent.splice(key,1); else delete parent[key];
    } else if (typeof token === "object" && absent) {
      if (!Array.isArray(parent)) { conflicts.push(label(op.path)); continue; }
      parent.push(structuredClone(op.value));
    } else { parent[key] = structuredClone(op.value); }
    changed++;
  }
  // New editor-authored material is not silently rewritten or deleted.
  for (const page of result.pages) if (page.slug !== "people/moxi") findUnmoved(page,["pages",page.slug],conflicts);
  return conflicts.length ? {manifest:null, conflicts:[...new Set(conflicts)], changed:0} : {manifest:result, conflicts:[], changed};
}
