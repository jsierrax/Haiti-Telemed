/*
  Light and night mode. Until you pick one with the switch, the site follows your system setting
  (and changes with it, for example at sunset). Your pick is saved in this browser.

  A small script in index.html applies the theme before the page is drawn, so a page never
  flashes in the wrong colors. It uses the same storage key as KEY below: keep them in sync.
*/

export type Theme = "light" | "dark";

const KEY = "theme";
const systemLight = window.matchMedia("(prefers-color-scheme: light)");
const listeners = new Set<() => void>();

function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function systemTheme(): Theme {
  return systemLight.matches ? "light" : "dark";
}

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  // the browser's own bars (tab strip, mobile address bar) match the page
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "light" ? "#ffffff" : "#000000");
  for (const listener of listeners) listener();
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function setTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // storage is blocked: the pick lasts until the page is reloaded
  }
  applyTheme(theme);
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// no pick saved yet: follow the system setting when it changes
systemLight.addEventListener("change", () => {
  if (!savedTheme()) applyTheme(systemTheme());
});

// a pick made in another tab of the site applies here too
window.addEventListener("storage", (event) => {
  if (event.key === KEY) applyTheme(savedTheme() ?? systemTheme());
});
