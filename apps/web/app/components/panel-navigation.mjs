// Read the router's accepted intent (also covers POP). Never use the click
// itself: a dirty-form blocker may cancel it. This is display-only metadata.
export function requestedPanel(location, navigation, panelTabs) {
  const next = navigation.location;
  if (
    !panelTabs?.length ||
    navigation.state !== "loading" ||
    !next ||
    next.pathname !== location.pathname ||
    (navigation.formMethod && navigation.formMethod.toUpperCase() !== "GET")
  )
    return null;
  const target = (search) => {
    const q = new URLSearchParams(search);
    const raw = q.get("tab");
    return {
      tab: panelTabs.includes(raw) ? raw : panelTabs[0],
      page: Math.max(1, Math.min(1000, parseInt(q.get("page"), 10) || 1)),
    };
  };
  const from = target(location.search),
    to = target(next.search);
  return from.tab !== to.tab ||
    (location.pathname === "/workspace" && from.page !== to.page)
    ? to
    : null;
}
