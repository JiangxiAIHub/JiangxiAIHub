import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addEntry,
  cascadeKeys,
  changeCounts,
  clone,
  editableLeaves,
  makeKey,
  moveEntry,
  newPage,
  newSection,
  removeEntry,
  validKey,
  validSlug,
  writeLeaf,
} from "../apps/web/app/admin/content-model.mjs";
import { validateManifest } from "../apps/api/src/content/validate.mjs";
const fixture = JSON.parse(
  readFileSync(
    new URL("../apps/api/content/public-pages.json", import.meta.url),
    "utf8"
  )
);
test("new page and sections preserve valid structure; identifiers include normalized two-level routes", () => {
  assert.equal(validSlug("public/new-page"), true);
  assert.equal(validSlug("../private"), false);
  assert.equal(validKey("foo/bar"), false);
  const draft = clone(fixture),
    p = newPage("qa-editorial-test", "测试新页面", "可验证描述");
  p.sections.push(newSection("extra", "新增栏目"));
  draft.pages.push(p);
  validateManifest(draft);
  assert.deepEqual(changeCounts(fixture, draft).added, {
    pages: 1,
    sections: 2,
    entries: 2,
  });
});
test("rich entries edit and reorder their actual sibling references; deletion removes references", () => {
  const s = newSection("intro", "Test");
  addEntry(s, "faq", "a");
  addEntry(s, "faq", "b");
  assert.equal(moveEntry(s, "b", -1), true);
  assert.deepEqual(
    s.entries.map((e) => e.key),
    ["root", "b", "a"]
  );
  assert.deepEqual(s.entries[0].node.children.slice(-2), [
    { ref: "b" },
    { ref: "a" },
  ]);
  const e = s.entries[1],
    leaf = editableLeaves(e.node).find((l) => l.type === "text");
  const n = writeLeaf(e.node, leaf.path, "真实内容");
  assert.equal(editableLeaves(n)[0].value, "真实内容");
  assert.notEqual(editableLeaves(e.node)[0].value, "真实内容");
  removeEntry(s, "b");
  assert.equal(
    s.entries.some((x) => x.key === "b"),
    false
  );
  assert.equal(JSON.stringify(s).includes('"ref":"b"'), false);
});
test("gallery records use widget order, not hardcoded refs", () => {
  const s = newSection("gallery", "Photos");
  addEntry(s, "gallery-photo", "photo-a");
  addEntry(s, "gallery-photo", "photo-b");
  assert.equal(
    s.entries[0].node.children.filter((x) => x.widget === "gallery").length,
    1
  );
  assert.equal(moveEntry(s, "photo-b", -1), true);
  assert.deepEqual(
    s.entries.slice(1).map((e) => e.key),
    ["photo-b", "photo-a"]
  );
  assert.equal(
    makeKey(
      "photo-b",
      s.entries.map((x) => x.key)
    ),
    "photo-b-2"
  );
});
test("deleting parent rich record removes exclusive descendants while preserving unrelated records", () => {
  const s = newSection("intro", "Test");
  addEntry(s, "faq", "outer");
  addEntry(s, "faq", "nested");
  addEntry(s, "faq", "other");
  const root = s.entries[0].node;
  root.children = root.children.filter((x) => x.ref !== "nested");
  s.entries
    .find((x) => x.key === "outer")
    .node.children.push({ ref: "nested" });
  assert.deepEqual(cascadeKeys(s, "outer"), ["outer", "nested"]);
  removeEntry(s, "outer");
  assert.deepEqual(
    s.entries.map((x) => x.key),
    ["root", "other"]
  );
  assert.throws(() => removeEntry(s, "root"));
});
