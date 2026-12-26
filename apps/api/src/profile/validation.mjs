// Public choices are stable machine values. Only the current member can access their
// selections; membership profiles are deliberately separate from the public talent list.
export const HOMETOWNS = Object.freeze([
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
  "developer",
  "creator",
  "business",
  "opc",
  "academic",
  "other",
]);
const LIMITS = Object.freeze({
  nickname: 40,
  contactValue: 64,
  school: 100,
  otherRole: 100,
  introduction: 1000,
});
const KEYS = new Set([
  ...Object.keys(LIMITS),
  "contactType",
  "hometown",
  "roles",
]);
const textSize = (s) => [...s].length;

export const emptyDraft = () => ({
  nickname: "",
  contactType: "",
  contactValue: "",
  hometown: "",
  roles: [],
  school: "",
  otherRole: "",
  introduction: "",
});

// Validate types and upper bounds even when saving a partial draft. On submit,
// validate also the resulting merged form, not just keys included in the request.
export function applyPatch(previous, input, complete) {
  const data = { ...previous },
    fields = {};
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !KEYS.has(key))
  ) {
    return { fields: { _form: "资料格式不正确，或包含不可修改的字段。" } };
  }
  for (const [key, value] of Object.entries(input)) {
    if (key === "roles") {
      if (
        !Array.isArray(value) ||
        value.length > 2 ||
        value.some((role) => !ROLES.includes(role)) ||
        new Set(value).size !== value.length
      ) {
        fields.roles = "请选择最多两种不同的身份。";
      } else data.roles = [...value];
      continue;
    }
    if (typeof value !== "string") {
      fields[key] = "请填写文字。";
      continue;
    }
    const val = value.replace(/\r\n?/g, "\n").trim();
    if (
      /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(val) ||
      (key !== "introduction" && /[\t\n]/u.test(val))
    ) {
      fields[key] = "输入中包含无效字符。";
      continue;
    }
    if (key in LIMITS && textSize(val) > LIMITS[key])
      fields[key] = `最多填写 ${LIMITS[key]} 个字。`;
    else if (key === "contactType" && !["", "wechat", "phone"].includes(val))
      fields[key] = "请选择微信号或手机号。";
    else if (key === "hometown" && val && !HOMETOWNS.includes(val))
      fields[key] = "请选择列表中的家乡。";
    else data[key] = val;
  }
  // Dropping a role erases previously collected conditional details. A client
  // cannot smuggle school/employer/contact details through unchecked columns.
  if (!data.roles.includes("academic")) data.school = "";
  if (!data.roles.includes("other")) data.otherRole = "";
  if (complete) {
    if (!data.nickname) fields.nickname ??= "请填写称呼或昵称。";
    if (!data.contactType) fields.contactType ??= "请选择微信号或手机号。";
    if (!data.contactValue) fields.contactValue ??= "请留下微信号或手机号。";
    else if (
      data.contactType === "wechat" &&
      !/^[a-zA-Z][a-zA-Z0-9_-]{5,31}$/.test(data.contactValue)
    ) {
      fields.contactValue ??=
        "微信号需以字母开头，使用 6～32 位字母、数字、下划线或短横线。";
    } else if (
      data.contactType === "phone" &&
      (!/^\+?[0-9 ()-]+$/.test(data.contactValue) ||
        !/^\d{7,15}$/.test(data.contactValue.replace(/\D/g, "")))
    ) {
      fields.contactValue ??= "请填写含 7～15 位数字的手机号，可带国际区号。";
    }
    if (!data.hometown) fields.hometown ??= "请选择家乡。";
    if (!data.roles.length) fields.roles ??= "请至少选择一种身份。";
    if (data.roles.includes("other") && !data.otherRole)
      fields.otherRole ??= "请简短描述你的身份。";
    if (!data.introduction)
      fields.introduction ??= "请聊聊自己，或最想在社区做什么。";
  }
  return Object.keys(fields).length ? { fields } : { data };
}
