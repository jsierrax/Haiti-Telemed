import { useSyncExternalStore } from "react";
import { useProdT } from "../i18n";
import { currentSet, setThemeSet, subscribeSet } from "../themeSet";

/**
 * The Mono / Electric switch: Electric adds Midnight blue as the one accent colour. Screen readers
 * hear it as an "Electric colours" switch, on or off.
 */
export default function SetToggle() {
  const { t } = useProdT();
  const set = useSyncExternalStore(subscribeSet, currentSet);
  const electric = set === "electric";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={electric}
      aria-label={t("shell.set.label")}
      title={electric ? t("shell.set.toMono") : t("shell.set.toElectric")}
      className="set-toggle"
      data-testid="set-toggle"
      onClick={() => setThemeSet(electric ? "mono" : "electric")}
    >
      <span className="set-toggle__swatch" aria-hidden="true" />
      {electric ? t("shell.set.electric") : t("shell.set.mono")}
    </button>
  );
}
