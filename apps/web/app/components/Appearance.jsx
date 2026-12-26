import { createContext, useContext, useEffect, useState } from "react";

const AppearanceContext = createContext(null);
export const APPEARANCES = ["system", "light", "dark"];
export function readAppearance(cookie) {
  const value = cookie?.match(
    /(?:^|;\s*)jx_appearance=(light|dark|system)(?:;|$)/
  )?.[1];
  return APPEARANCES.includes(value) ? value : "system";
}

export function useAppearance(initial) {
  const [appearance, setAppearance] = useState(
    APPEARANCES.includes(initial) ? initial : "system"
  );
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  function select(value) {
    if (!APPEARANCES.includes(value)) return;
    setAppearance(value);
    // This preference is not an authentication cookie. Browser persistence feeds
    // the root SSR loader, so reloading never paints the wrong explicit mode.
    document.cookie =
      "jx_appearance=" +
      value +
      "; Path=/; Max-Age=31536000; SameSite=Lax" +
      (window.location.protocol === "https:" ? "; Secure" : "");
  }
  return { appearance, select, ready };
}

export const AppearanceProvider = AppearanceContext.Provider;

export function AppearanceSelect() {
  const context = useContext(AppearanceContext);
  if (!context) return null;
  return (
    <label className="jx-appearance">
      <span className="sr-only">外观</span>
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      >
        <rect x="3" y="3" width="18" height="18" rx="4" />
        <path d="M12 3v18" />
        <path
          d="M12 3h5a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4h-5z"
          fill="currentColor"
          strokeWidth="0"
        />
      </svg>
      <select
        aria-label="外观"
        disabled={!context.ready}
        value={context.appearance}
        onChange={(event) => context.select(event.target.value)}
      >
        <option value="system">跟随系统</option>
        <option value="light">浅色</option>
        <option value="dark">深色</option>
      </select>
    </label>
  );
}
