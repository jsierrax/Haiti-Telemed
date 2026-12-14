/*
  The page's language, English or French, shared by the demo and the production page. Until you
  pick one with the switch, the page follows the browser's language. Your pick is saved in this
  browser and sets <html lang>. A small script in index.html applies it before the page is drawn:
  keep KEY in sync.

  The switches' own labels are here too, so the production page doesn't carry the demo's text.
*/

export type Lang = "en" | "fr";

const KEY = "lang";
const listeners = new Set<() => void>();

function savedLang(): Lang | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === "en" || value === "fr" ? value : null;
  } catch {
    return null;
  }
}

function browserLang(): Lang {
  return navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
}

function applyLang(lang: Lang): void {
  document.documentElement.lang = lang;
  for (const listener of listeners) listener();
}

export function currentLang(): Lang {
  return document.documentElement.lang === "fr" ? "fr" : "en";
}

export function setLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // storage is blocked: the pick lasts until the page is reloaded
  }
  applyLang(lang);
}

export function subscribeLang(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// a pick made in another tab of the page applies here too
window.addEventListener("storage", (event) => {
  if (event.key === KEY) applyLang(savedLang() ?? browserLang());
});

/** The labels of the language and light / night switches. */
export const SWITCH_TEXT: Record<
  Lang,
  { langSwitch: string; langCode: string; themeLabel: string; toLight: string; toNight: string }
> = {
  en: {
    langSwitch: "Passer en français",
    langCode: "FR",
    themeLabel: "Night mode",
    toLight: "Switch to light mode",
    toNight: "Switch to night mode",
  },
  fr: {
    langSwitch: "Switch to English",
    langCode: "EN",
    themeLabel: "Mode nuit",
    toLight: "Passer en mode clair",
    toNight: "Passer en mode nuit",
  },
};
