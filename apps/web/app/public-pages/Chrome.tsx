import { Link, NavLink, useLocation } from "@remix-run/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { NavItem, PublicContent } from "./content-model";
import { AppearanceSelect } from "../components/Appearance";
import { BrandIdentity } from "../components/BrandIdentity";
import { SectionContent } from "./RenderContent";
import { safeAttributes, safeHref } from "./safe-attributes";

export function PublicNavigation({
  data,
  account,
}: {
  data: PublicContent;
  account?: ReactNode;
}) {
  const nav = data.nav;
  const { pathname } = useLocation();
  const [expanded, setExpanded] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [menuState, setMenuState] = useState<"closed" | "hovered" | "pinned">(
    "closed"
  );
  const more = menuState !== "closed";
  const [scrolled, setScrolled] = useState(false);
  const navRoot = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const dropdown = useRef<HTMLDivElement>(null);
  const close = () => {
    setMenuState("closed");
    setExpanded(false);
  };
  useEffect(close, [pathname]);
  useEffect(() => {
    const scroll = () => setScrolled(window.scrollY > 12);
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !navRoot.current?.contains(e.target))
        setExpanded(false);
      if (e.target instanceof Node && !dropdown.current?.contains(e.target))
        setMenuState("closed");
    };
    const wide = window.matchMedia("(min-width: 1101px)");
    const resize = () => {
      if (wide.matches) setExpanded(false);
    };
    window.addEventListener("scroll", scroll, { passive: true });
    scroll();
    document.addEventListener("pointerdown", outside);
    wide.addEventListener("change", resize);
    return () => {
      window.removeEventListener("scroll", scroll);
      document.removeEventListener("pointerdown", outside);
      wide.removeEventListener("change", resize);
    };
  }, []);
  useEffect(() => {
    document.body.classList.toggle("nav-open", expanded);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (more) {
        setMenuState("closed");
        moreButton.current?.focus();
      } else if (expanded) {
        setExpanded(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.body.classList.remove("nav-open");
      document.removeEventListener("keydown", escape);
    };
  }, [expanded, more]);
  const links = (rows: NavItem[]) =>
    rows
      .filter((row) => safeHref(row.href) && row.href.startsWith("/"))
      .map(({ href, label }) => (
        <NavLink key={href} to={href} end={href === "/"} onClick={close}>
          {label}
        </NavLink>
      ));
  if (!nav || !Array.isArray(nav.primary) || !Array.isArray(nav.secondary))
    return null;
  return (
    <>
      <a className="skip-link" href="#main-content">
        跳至正文
      </a>
      <nav
        className={`nav${scrolled ? " scrolled" : ""}`}
        ref={navRoot}
        onBlur={(e) => {
          if (
            e.relatedTarget &&
            !e.currentTarget.contains(e.relatedTarget as Node)
          )
            close();
        }}
        id="nav"
        aria-label="主导航"
      >
        <div className="container nav-inner">
          <Link to="/" className="brand" onClick={close}>
            <BrandIdentity attributes={safeAttributes(nav.brand)} />
          </Link>
          <div
            className={`nav-links${expanded ? " show" : ""}`}
            id="primaryNav"
          >
            {links(nav.primary)}
            <div
              ref={dropdown}
              className={`nav-dropdown${more ? " open" : ""}`}
              onPointerEnter={(e) => {
                if (
                  e.pointerType === "mouse" &&
                  window.matchMedia("(hover: hover) and (min-width: 1101px)")
                    .matches
                ) {
                  setMenuState((s) => (s === "closed" ? "hovered" : s));
                }
              }}
              onPointerLeave={(e) => {
                if (!e.currentTarget.contains(document.activeElement))
                  setMenuState((s) => (s === "hovered" ? "closed" : s));
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                  setMenuState("closed");
              }}
            >
              <button
                ref={moreButton}
                className="nav-drop-trigger"
                type="button"
                aria-expanded={more}
                disabled={!ready}
                aria-controls="moreLinks"
                onClick={() =>
                  setMenuState((s) => (s === "pinned" ? "closed" : "pinned"))
                }
              >
                <span>更多</span>
                <svg
                  className="jx-nav-chevron"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              <div id="moreLinks" className="nav-drop-menu" hidden={!more}>
                {links(nav.secondary)}
              </div>
            </div>
            {pathname !== "/workspace" && safeHref(nav.contact.href) && (
              <Link to={nav.contact.href} className="nav-cta" onClick={close}>
                {nav.contact.label}
              </Link>
            )}
          </div>
          <div className="jx-nav-tools">
            <AppearanceSelect />
            {account}
            <button
              className="nav-toggle"
              type="button"
              id="navToggle"
              ref={menuButton}
              aria-label={expanded ? "关闭菜单" : "菜单"}
              aria-expanded={expanded}
              disabled={!ready}
              aria-controls="primaryNav"
              onClick={() => {
                setExpanded(!expanded);
                if (!expanded)
                  requestAnimationFrame(() =>
                    navRoot.current
                      ?.querySelector<HTMLAnchorElement>("#primaryNav > a")
                      ?.focus()
                  );
                setMenuState("closed");
              }}
            >
              <span />
              <span />
              <span />
            </button>
          </div>
        </div>
      </nav>
    </>
  );
}
export function PublicFooter({ data }: { data: PublicContent }) {
  const nav = data.nav;
  const { pathname } = useLocation();
  return (
    <>
      {data.sections.map((section) => (
        <SectionContent key={section.key} section={section} />
      ))}
      {[
        "/",
        ...(nav?.primary || []).map((u) => u.href),
        ...(nav?.secondary || []).map((u) => u.href),
      ].includes(pathname) && (
        <Link to="/#join" className="float-cta" aria-label="联系我们">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>联系我们</span>
        </Link>
      )}
    </>
  );
}
