import test from "node:test";
import assert from "node:assert/strict";
import { requestedPanel } from "../apps/web/app/components/panel-navigation.mjs";
const members = ["overview", "events"];
const admin = ["members", "content"];
const loc = (pathname, search = "") => ({ pathname, search });
const loading = (location, more) => ({ state: "loading", location, ...more });
test("canonical workspace destinations include a default tab and bounded pagination", () => {
  const page = loc("/workspace", "?tab=events");
  assert.deepEqual(requestedPanel(page, loading(loc("/workspace")), members), {
    tab: "overview",
    page: 1,
  });
  assert.deepEqual(
    requestedPanel(
      page,
      loading(loc("/workspace", "?tab=events&page=5000")),
      members
    ),
    { tab: "events", page: 1000 }
  );
  assert.equal(
    requestedPanel(
      page,
      loading(loc("/workspace", "?tab=events&page=bad")),
      members
    ),
    null
  );
});
test("only actual same-shell read navigation is optimistic", () => {
  const page = loc("/admin"),
    target = loc("/admin", "?tab=content");
  assert.deepEqual(requestedPanel(page, loading(target), admin), {
    tab: "content",
    page: 1,
  });
  for (const nav of [
    { state: "idle" },
    { state: "submitting", location: target },
    loading(target, { formMethod: "POST" }),
    loading(loc("/workspace", "?tab=content")),
    loading(loc("/admin", "?tab=invalid")),
    loading(loc("/admin", "?page=2")),
  ])
    assert.equal(requestedPanel(page, nav, admin), null);
  assert.equal(requestedPanel(page, loading(target), undefined), null);
});
