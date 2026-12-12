import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

export function systemOf(): "windows" | "macos" | "linux" {
  if (/Windows/i.test(navigator.userAgent)) return "windows";
  if (/Mac OS X|Macintosh/i.test(navigator.userAgent)) return "macos";
  return "linux";
}

type ThemeSetting = "light" | "dark" | "system";
type Theme = "light" | "dark";

const THEME_KEY = "summonmade.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Until the person chooses a theme, the theme that the page set on the root element counts. */
function readThemeSetting(): ThemeSetting {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    // Storage can be blocked; the theme of the page is the default.
  }
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

const resolve = (setting: ThemeSetting): Theme => (setting === "system" ? (matchMedia(DARK_QUERY).matches ? "dark" : "light") : setting);

/** Call before the first paint, so that it has the right colors. */
export function applyTheme(setting: ThemeSetting = readThemeSetting()): Theme {
  const theme = resolve(setting);
  document.documentElement.dataset.theme = theme;
  return theme;
}

export function useThemeSetting(): [ThemeSetting, (setting: ThemeSetting) => void, Theme] {
  const [setting, setSetting] = useState(readThemeSetting);
  const [theme, setTheme] = useState(() => resolve(setting));
  useEffect(() => {
    setTheme(applyTheme(setting));
    if (setting !== "system") return;
    const media = matchMedia(DARK_QUERY);
    const change = () => setTheme(applyTheme(setting));
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [setting]);
  const save = (next: ThemeSetting) => {
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // The setting then holds until the app closes.
    }
    setSetting(next);
  };
  return [setting, save, theme];
}

export function ThemeSelect({ setting, onChange }: { setting: ThemeSetting; onChange: (setting: ThemeSetting) => void }) {
  return (
    <select className="theme-select" aria-label="Theme" title="Theme" value={setting} onChange={(e) => onChange(e.target.value as ThemeSetting)}>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
      <option value="system">System</option>
    </select>
  );
}

const icon = { width: 10, height: 10, viewBox: "0 0 10 10", "aria-hidden": true, focusable: false } as const;

export function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const appWindow = getCurrentWindow();
    let stop: (() => void) | undefined;
    let live = true;
    const update = () => void appWindow.isMaximized().then((m) => live && setMaximized(m));
    update();
    void appWindow.onResized(update).then((unlisten) => {
      if (live) stop = unlisten;
      else unlisten();
    });
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  const appWindow = getCurrentWindow();
  return (
    <div className="window-buttons" role="group" aria-label="Window">
      <button type="button" className="window-button" aria-label="Minimize" title="Minimize" onClick={() => void appWindow.minimize()}>
        <svg {...icon}>
          <path d="M0 5.5h10" />
        </svg>
      </button>
      <button
        type="button"
        id="window-maximize"
        className="window-button"
        aria-label={maximized ? "Restore" : "Maximize"}
        onClick={() => void appWindow.toggleMaximize()}
      >
        {maximized ? (
          <svg {...icon}>
            <path d="M2.5 2.5v-2h7v7h-2" />
            <rect x="0.5" y="2.5" width="7" height="7" />
          </svg>
        ) : (
          <svg {...icon}>
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        )}
      </button>
      <button type="button" className="window-button close" aria-label="Close" title="Close" onClick={() => void appWindow.close()}>
        <svg {...icon}>
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
        </svg>
      </button>
    </div>
  );
}
