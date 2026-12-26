// Original design language applies to the complete document, including navigation.
const classes: Record<string, string> = {
  "/404": "subpage-v3",
  "/about": "subpage-v3",
  "/aidaily": "subpage-v3 page-editorial page-utility",
  "/changelog": "subpage-v3 page-editorial page-utility",
  "/ecosystem": "subpage-v3 page-directory",
  "/events/ganzhou-ai-launch": "subpage-v3 page-editorial",
  "/events/ganzhou-ai-visit": "subpage-v3 page-editorial",
  "/events/jiangxi-ai-ecosystem": "subpage-v3 page-editorial",
  "/events/jingdezhen-ai": "subpage-v3 page-editorial",
  "/events/opc-chengmai-ai": "subpage-v3 page-editorial",
  "/events/yichun-ai-meet": "subpage-v3 page-editorial",
  "/events": "subpage-v3 page-editorial",
  "/": "home-v3",
  "/opc": "opc-v2 subpage-v3 page-directory",
  "/solutions": "service-v2 subpage-v3 page-conversion",
  "/talents": "subpage-v3 page-directory",
};
export const publicBodyClass = (path: string) =>
  classes[path.replace(/\.html$/, "").replace(/\/$/, "") || "/"] ??
  "subpage-v3";
