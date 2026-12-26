// Allowlist for canonicalizing old public bookmarks (never redirect to a user-supplied URL).
export const legacyPaths: Record<string, string> = {
  "/404.html": "/404",
  "/about.html": "/about",
  "/aidaily.html": "/aidaily",
  "/changelog.html": "/changelog",
  "/ecosystem.html": "/ecosystem",
  "/events/ganzhou-ai-launch.html": "/events/ganzhou-ai-launch",
  "/events/ganzhou-ai-visit.html": "/events/ganzhou-ai-visit",
  "/events/jiangxi-ai-ecosystem.html": "/events/jiangxi-ai-ecosystem",
  "/events/jingdezhen-ai.html": "/events/jingdezhen-ai",
  "/events/opc-chengmai-ai.html": "/events/opc-chengmai-ai",
  "/events/yichun-ai-meet.html": "/events/yichun-ai-meet",
  "/events.html": "/events",
  "/index.html": "/",
  "/opc.html": "/opc",
  "/solutions.html": "/solutions",
  "/talents.html": "/talents",
};
