// Presentation-only upgrade for the registered default logo. The original
// asset and its CMS/media inventory remain intact; an administrator's custom
// logo continues to render unchanged.
const officialWordmark = "/img/jiangxi-ai-logo-official.webp";
const defaultLabel = "江西 AI 圈";
export const communityMark = "/brand/community-mark.webp";
export function isOfficialBrand(src) {
  return (
    src === officialWordmark ||
    src === "https://jiangxiai.top" + officialWordmark
  );
}
export function BrandMark({ className = "jx-brand-mark" }) {
  return (
    <img
      className={className}
      src={communityMark}
      alt=""
      width="40"
      height="40"
      decoding="async"
    />
  );
}

export function BrandIdentity({ attributes = {} }) {
  if (attributes.src && !isOfficialBrand(attributes.src)) {
    return <img {...attributes} className="brand-logo" />;
  }
  return (
    <span className="jx-brand-lockup">
      <BrandMark />
      <span className="jx-brand-label">{attributes.alt || defaultLabel}</span>
    </span>
  );
}
