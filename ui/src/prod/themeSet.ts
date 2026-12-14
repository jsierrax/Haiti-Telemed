/*
  The icon and colour set, after Metis's Preferences → Appearance (doc/comparisons/METIS_DESIGN.md):
  Mono (black, greys and white) or Electric (Mono with Midnight blue). It combines with the light /
  night switch (src/lib/theme.ts). The pick is saved in this browser; prod/index.html applies it
  before the page is drawn, with the same storage key as KEY below: keep them in sync.
*/

export type ThemeSet = "mono" | "electric";

export const SET_KEY = "theme-set";
const listeners = new Set<() => void>();

const saved = (): ThemeSet | null => {
  try {
    const v = localStorage.getItem(SET_KEY);
    return v === "mono" || v === "electric" ? v : null;
  } catch {
    return null;
  }
};

function applySet(set: ThemeSet): void {
  if (set === "electric") document.documentElement.dataset.set = "electric";
  else delete document.documentElement.dataset.set;
  for (const l of listeners) l();
}

export const currentSet = (): ThemeSet =>
  document.documentElement.dataset.set === "electric" ? "electric" : "mono";

export function setThemeSet(set: ThemeSet): void {
  try {
    localStorage.setItem(SET_KEY, set);
  } catch {
    // storage is blocked: the pick lasts until the page is reloaded
  }
  applySet(set);
}

export function subscribeSet(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// A pick made in another tab applies here too.
window.addEventListener("storage", (event) => {
  if (event.key === SET_KEY) applySet(saved() ?? "mono");
});
