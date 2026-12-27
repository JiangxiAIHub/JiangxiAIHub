import type { ReactNode } from "react";
import { useAppearanceMode } from "../components/Appearance";
import { partnerMarks } from "./partner-marks";

// Always preserve CMS names, custom markup, contact links and entry order. A
// missing or unknown mark stays a real name, never a synthetic look-alike.
export function PartnerIdentity({ name, plainName, children }: { name: string; plainName: boolean; children: ReactNode }) {
  const mark = partnerMarks.get(name.trim().toLowerCase());
  const mode = useAppearanceMode();
  const night = mode === "system" ? "(prefers-color-scheme: dark)" : mode === "dark" ? "all" : "not all";
  return <>
    {mark && <span aria-hidden="true" className={`jx-partner-mark${mark.plate ? " needs-plate" : ""}${mark.wide ? " wide" : ""}`}>
      <picture>
      {mark.night && <source media={night} srcSet={`/partners/${mark.slug}-dark.webp`} />}
      <img src={`/partners/${mark.slug}.webp`} width="40" height="40" alt="" loading="lazy" decoding="async" />
      </picture>
    </span>}
    {/* A verified readable wordmark replaces only a plain visual label.
        The original CMS name still exists in the accessibility tree.
        Rich labels/links are never clipped or replaced. */}
    <span className={`jx-partner-name${mark?.wide && plainName ? " jx-wordmark-caption" : ""}`}>{children}</span>
  </>;
}

// Original, decorative river contours; not a geographic map or city data.
export function RiverContours() {
  return <svg viewBox="0 0 420 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" className="jx-river-contours" fill="none" stroke="currentColor">
    {Array.from({ length: 13 }, (_, i) => <path key={i} d={`M-30 ${128+i*7}C42 ${84+i*6} 69 ${22+i*4} 121 ${36+i*5}S209 ${142+i*5} 270 ${80+i*6} 345 ${9+i*6} 457 ${22+i*6}`} />)}
  </svg>;
}
