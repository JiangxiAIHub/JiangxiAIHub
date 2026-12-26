import test from "node:test";
import assert from "node:assert/strict";
import {
  CITIES,
  ROLES,
  fromProfile,
  changedFields,
  validateStep,
  resumeStep,
  safeReturn,
  cpLength,
} from "../apps/web/app/onboarding/model.mjs";
import {
  HOMETOWNS,
  ROLES as API_ROLES,
  applyPatch,
  emptyDraft,
} from "../apps/api/src/profile/validation.mjs";

test("front and back agree on all prefectures, outside option, and role codes", () => {
  assert.equal(CITIES.length, 12);
  assert.deepEqual(CITIES, HOMETOWNS);
  assert.deepEqual(
    ROLES.map(([id]) => id),
    API_ROLES
  );
});
const valid = {
  ...fromProfile(),
  nickname: "小赣",
  contactType: "wechat",
  contactValue: "Jiangxi_28",
  hometown: "九江",
  roles: ["academic", "other"],
  school: "",
  otherRole: "社区志愿者",
  introduction: "希望认识同城同行。",
};
test("resume uses first unfinished step; final visit still requires server completion", () => {
  assert.equal(resumeStep(fromProfile()), 0);
  assert.equal(resumeStep({ ...valid, roles: [] }), 1);
  assert.equal(resumeStep({ ...valid, introduction: "" }), 2);
  assert.equal(resumeStep(valid), 2);
  assert.deepEqual(applyPatch(emptyDraft(), valid, true).data, valid);
});
test("email-originated and D1V sessions use a single field allowlist without identifiers", () => {
  const draft = fromProfile({
    ...valid,
    userId: 2,
    email: "private@example.invalid",
    revision: 70,
    completed: false,
  });
  assert.deepEqual(draft, valid);
  const changed = changedFields(valid, { ...valid, nickname: "小赣 B" });
  assert.deepEqual(changed, { nickname: "小赣 B" });
  assert.deepEqual(
    changedFields(valid, { ...valid, roles: [...valid.roles] }),
    {}
  );
});
test("optional school, custom other, role limit, contact form and free-form purpose", () => {
  assert.equal(validateStep(valid, 0).contactValue, undefined);
  assert.equal(
    validateStep(
      { ...valid, contactType: "phone", contactValue: "+86 138-0000-0000" },
      0
    ).contactValue,
    undefined
  );
  assert.ok(validateStep({ ...valid, contactValue: "123" }, 0).contactValue);
  for (const roles of [
    [],
    ["academic", "other", "opc"],
    ["developer", "developer"],
  ])
    assert.ok(validateStep({ ...valid, roles }, 1).roles);
  assert.ok(validateStep({ ...valid, otherRole: "" }, 1).otherRole);
  assert.deepEqual(
    validateStep({ ...valid, roles: ["academic"], school: "" }, 1),
    {}
  );
  assert.deepEqual(
    validateStep({ ...valid, introduction: "单纯想认识同城同行" }, 2),
    {}
  );
  assert.equal(cpLength("赣🌄"), 2);
});
test("post-login navigation allows only local community URLs and never loops into auth", () => {
  for (const value of [
    null,
    "https://elsewhere.invalid",
    "//elsewhere.invalid",
    "/\\elsewhere.invalid",
    "/\\evil",
    "/p/..//elsewhere.invalid",
    "/api/auth/logout",
    "/a/../login?next=/",
    "/login",
    "/api",
    "javascript:alert(1)",
  ])
    assert.equal(safeReturn(value), "/", String(value));
  assert.equal(
    safeReturn("/events?city=nanchang#upcoming"),
    "/events?city=nanchang#upcoming"
  );
});
