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

// Read the existing preference (including server-rendered cookie choice)
// without creating a second, independently persisted preference.
export function useAppearanceMode() {
  return useContext(AppearanceContext)?.appearance || "system";
}

export const AppearanceProvider = AppearanceContext.Provider;

const modeLabel = { system: "跟随系统", light: "浅色", dark: "深色" };
function AppearanceIcon({ appearance }) {
  return (
    <svg
      key={appearance}
      className="jx-appearance-icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {appearance === "light" ? (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M19.07 4.93l-1.42 1.42M6.35 17.65l-1.42 1.42" />
        </>
      ) : appearance === "dark" ? (
        <path d="M20.8 14.9A9 9 0 0 1 9.1 3.2a9 9 0 1 0 11.7 11.7Z" />
      ) : (
        <>
          <rect x="3" y="4.5" width="18" height="13" rx="2" />
          <path d="M12 17.5V21M8.5 21h7" />
        </>
      )}
    </svg>
  );
}
export function AppearanceSelect() {
  const context = useContext(AppearanceContext);
  if (!context) return null;
  return (
    <label
      className="jx-appearance"
      title={"外观：" + modeLabel[context.appearance]}
    >
      <span className="sr-only">外观</span>
      <AppearanceIcon appearance={context.appearance} />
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
