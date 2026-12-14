import { useSyncExternalStore } from "react";
import moonIcon from "../assets/icons/moon.svg";
import sunIcon from "../assets/icons/sun.svg";
import { cssUrl } from "../lib/cssUrl";
import { currentLang, SWITCH_TEXT, subscribeLang } from "../lib/lang";
import { currentTheme, setTheme, subscribeTheme } from "../lib/theme";

/**
 * The light / night switch: a bracketed button like the menu items, showing the current mode
 * (moon at night, sun in light mode). Screen readers hear it as a "Night mode" switch, on or off, in
 * the page's language.
 */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme);
  const text = SWITCH_TEXT[useSyncExternalStore(subscribeLang, currentLang)];
  const night = theme === "dark";
  const mask = cssUrl(night ? moonIcon : sunIcon);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={night}
      aria-label={text.themeLabel}
      title={night ? text.toLight : text.toNight}
      className={`bracketed theme-toggle ${className}`.trim()}
      onClick={() => setTheme(night ? "light" : "dark")}
    >
      <span
        className="theme-toggle__icon"
        aria-hidden="true"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      />
    </button>
  );
}
