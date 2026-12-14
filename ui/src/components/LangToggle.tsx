import { useSyncExternalStore } from "react";
import { currentLang, SWITCH_TEXT, setLang, subscribeLang } from "../lib/lang";

/**
 * The English / French switch: a bracketed button like the light / night switch, showing the
 * language it switches to. Its label is written in that language, so a reader who doesn't know the
 * current one can still find it.
 */
export default function LangToggle() {
  const lang = useSyncExternalStore(subscribeLang, currentLang);
  const text = SWITCH_TEXT[lang];
  const other = lang === "en" ? "fr" : "en";
  return (
    <button
      type="button"
      lang={other}
      aria-label={text.langSwitch}
      title={text.langSwitch}
      className="bracketed lang-toggle"
      onClick={() => setLang(other)}
    >
      {text.langCode}
    </button>
  );
}
