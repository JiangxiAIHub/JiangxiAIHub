const allowed = new Set(
  "className id title role href rel target alt src srcSet sizes loading decoding width height type dateTime viewBox fill stroke strokeWidth cx cy r x1 y1 x2 y2 points d open hidden aria-label aria-labelledby aria-hidden fetchPriority".split(
    " "
  )
);
const styleKeys = new Set(
  "flexWrap gap inset marginRight opacity position zIndex background backgroundColor color padding paddingTop margin marginTop marginBottom textAlign fontFamily fontWeight fontSize border borderColor lineHeight textDecoration maxWidth display alignItems justifyContent letterSpacing whiteSpace".split(
    " "
  )
);

export function safeHref(v: unknown, image = false): v is string {
  if (
    typeof v !== "string" ||
    /[\\\u0000-\u001f\u007f]/.test(v) ||
    v.startsWith("//")
  )
    return false;
  if (v.startsWith("/")) {
    try {
      const resolved = new URL(v, "https://site.invalid");
      const decoded = decodeURIComponent(resolved.pathname);
      return (
        resolved.origin === "https://site.invalid" &&
        !decoded.startsWith("//") &&
        !/[\\\u0000-\u001f]/.test(decoded)
      );
    } catch {
      return false;
    }
  }
  if (!image && v.startsWith("#")) return true;
  if (!image && v.startsWith("mailto:")) return true;
  try {
    const u = new URL(v);
    return (
      (u.protocol === "https:" || (!image && u.protocol === "http:")) &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}
export function safeAttributes(raw: Record<string, unknown> = {}) {
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "style" && value && typeof value === "object") {
      const style: Record<string, string> = {};
      for (const [property, v] of Object.entries(value)) {
        if (
          styleKeys.has(property) &&
          typeof v === "string" &&
          !/url\s*\(|expression\s*\(|[{};@\\]/i.test(v)
        )
          style[property] = v;
      }
      clean.style = style;
    } else if (["href", "src", "srcSet"].includes(key)) {
      if (safeHref(value, key !== "href")) clean[key] = value;
    } else if (allowed.has(key) || /^(?:aria|data)-[a-z0-9-]+$/.test(key)) {
      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      )
        clean[key] = value;
    }
  }
  if (clean.target !== "_blank") delete clean.target;
  if (clean.target === "_blank") clean.rel = "noopener noreferrer";
  return clean;
}
