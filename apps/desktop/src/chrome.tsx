import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

/**
 * The window chrome of the app: the theme setting and the window buttons of the app's own title
 * bar. Windows and Linux windows have no native title bar; the top bar of the app is the title bar,
 * with minimize, maximize and close buttons at the right. macOS keeps the native traffic lights,
 * which sit inside the top bar at the left.
 */

export type System = "windows" | "macos" | "linux";

export function systemOf(userAgent = navigator.userAgent): System {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Mac OS X|Macintosh/i.test(userAgent)) return "macos";
  return "linux";
}

export type ThemeSetting = "light" | "dark" | "system";
export type Theme = "light" | "dark";

const THEME_KEY = "summonmade.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * The saved theme setting. Until the person chooses one, the app keeps the theme that the page set
 * on the root element (data-theme="dark"), else the light theme.
 */
export function readThemeSetting(): ThemeSetting {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    // Storage can be blocked; the theme of the page is the default.
  }
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

const resolve = (setting: ThemeSetting): Theme => (setting === "system" ? (matchMedia(DARK_QUERY).matches ? "dark" : "light") : setting);

/** Sets the theme on the root element, so that the first paint has the right colors. */
export function applyTheme(setting: ThemeSetting = readThemeSetting()): Theme {
  const theme = resolve(setting);
  document.documentElement.dataset.theme = theme;
  return theme;
}

/** The theme setting, a function that saves a new setting, and the theme that the setting gives now. */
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

/**
 * Minimize, maximize or restore, and close, in the style of Windows. On Windows 11 a native area
 * over the maximize button (id "window-maximize") opens the snap layouts flyout on hover and
 * handles the mouse click; the click handler serves the keyboard and the other systems.
 */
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
