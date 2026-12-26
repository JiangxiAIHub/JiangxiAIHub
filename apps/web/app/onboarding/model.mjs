export const CITIES = Object.freeze([
  "南昌",
  "景德镇",
  "萍乡",
  "九江",
  "新余",
  "鹰潭",
  "赣州",
  "吉安",
  "宜春",
  "抚州",
  "上饶",
  "省外/海外",
]);
export const ROLES = Object.freeze([
  ["developer", "开发者 / 技术人员", "写代码、做 Agent、搭架构"],
  ["creator", "创作者 / 设计师", "内容、视觉、文创、音乐"],
  ["business", "企业经营者 / 业务负责人", "经营团队，推动业务落地"],
  ["opc", "OPC / 独立创业者", "一个人或小团队创业"],
  ["academic", "高校教师 / 在校学生", "教学、科研或正在求学"],
  ["other", "其他", "用自己的话介绍身份"],
]);
export const PROMPTS = [
  "聊聊我正在做的事",
  "学 AI 工具实操 / 参加夜校与沙龙",
  "找技术伙伴 / 组队参加赣客松",
  "为企业找 AI 落地场景或试点方案",
  "寻找创业辅导、路演评审或跨城交流",
  "单纯认识同城同行",
];
export const STEPS = ["基本信息", "当前身份", "自我介绍"];
export const FIELDS = [
  "nickname",
  "contactType",
  "contactValue",
  "hometown",
  "roles",
  "school",
  "otherRole",
  "introduction",
];
export const LIMITS = {
  nickname: 40,
  contactValue: 64,
  school: 100,
  otherRole: 100,
  introduction: 1000,
};
export const cpLength = (value = "") => Array.from(value).length;
export function fromProfile(profile = {}) {
  return Object.fromEntries(
    FIELDS.map((key) => [
      key,
      key === "roles"
        ? [...(profile?.roles || [])]
        : profile?.[key] || (key === "contactType" ? "wechat" : ""),
    ])
  );
}
export function changedFields(previous, next) {
  return Object.fromEntries(
    FIELDS.filter(
      (key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key])
    ).map((key) => [key, next[key]])
  );
}
export function validateStep(draft, step) {
  const errors = {};
  const val = (k) => (draft[k] || "").trim();
  if (step === 0) {
    if (!val("nickname") || cpLength(val("nickname")) > LIMITS.nickname)
      errors.nickname = "请输入 1–40 个字的称呼。";
    const contact = val("contactValue");
    if (draft.contactType === "wechat") {
      if (!/^[A-Za-z][A-Za-z0-9_-]{5,31}$/.test(contact))
        errors.contactValue =
          "微信号须以字母开头，共 6–32 位，可含数字、下划线和减号。";
    } else if (draft.contactType === "phone") {
      const digits = contact.replace(/\D/g, "");
      if (
        !/^\+?[0-9 ()-]+$/.test(contact) ||
        digits.length < 7 ||
        digits.length > 15 ||
        cpLength(contact) > 64
      )
        errors.contactValue =
          "请输入 7–15 位数字的电话，可包含国际区号、空格或短横线。";
    } else errors.contactType = "请选择联系方式。";
    if (!CITIES.includes(draft.hometown))
      errors.hometown = "请选择一个家乡选项。";
  } else if (step === 1) {
    const roles = draft.roles;
    if (
      !Array.isArray(roles) ||
      roles.length < 1 ||
      roles.length > 2 ||
      new Set(roles).size !== roles.length ||
      roles.some((r) => !ROLES.some(([id]) => r === id))
    )
      errors.roles = "请选择 1–2 项当前身份。";
    if (roles?.includes("academic") && cpLength(val("school")) > LIMITS.school)
      errors.school = "院校名称最多 100 个字。";
    if (
      roles?.includes("other") &&
      (!val("otherRole") || cpLength(val("otherRole")) > LIMITS.otherRole)
    )
      errors.otherRole = "请用 1–100 个字说明你的其他身份。";
  } else if (
    step === 2 &&
    (!val("introduction") ||
      cpLength(val("introduction")) > LIMITS.introduction)
  )
    errors.introduction = "请用 1–1000 个字介绍自己，内容不限。";
  return errors;
}
export function resumeStep(draft) {
  const pos = STEPS.findIndex(
    (_, i) => Object.keys(validateStep(draft, i)).length
  );
  return pos === -1 ? 2 : pos;
}
export function safeReturn(value) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u001f]/.test(value)
  )
    return "/";
  try {
    const u = new URL(value, "https://local.invalid");
    if (
      u.origin !== "https://local.invalid" ||
      u.pathname.startsWith("//") ||
      /^\/(?:api|login)(?:\/|$)/i.test(u.pathname)
    )
      return "/";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/";
  }
}
export async function api(
  path,
  { method = "GET", body, headers = {}, ...extra } = {}
) {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    ...extra,
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    /* Never show HTML error pages or transport internals to members. */
  }
  if (!response.ok)
    throw Object.assign(new Error("request_failed"), {
      status: response.status,
      data,
      retryAfter: Number(response.headers.get("Retry-After")) || 0,
    });
  return data;
}
