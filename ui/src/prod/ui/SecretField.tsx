import { useState } from "react";
import { useProdT } from "../i18n";
import CopyButton from "./CopyButton";

/** A secret's first characters, the rest masked: enough to recognise it, not to use it. */
export const masked = (value: string, shown = 6) =>
  value.length <= shown ? "•".repeat(value.length) : `${value.slice(0, shown)}${"•".repeat(18)}`;

/** A secret, masked until the person asks to see it, with a copy button. */
export default function SecretField({ value, label }: { value: string; label: string }) {
  const { t } = useProdT();
  const [shown, setShown] = useState(false);
  return (
    <span className="secret">
      <span className="mono secret__value" data-testid="secret-value">
        {shown ? value : masked(value)}
      </span>
      <button
        type="button"
        className="icon-button"
        aria-pressed={shown}
        aria-label={shown ? t("ui.hide", { what: label }) : t("ui.show", { what: label })}
        onClick={() => setShown((s) => !s)}
      >
        <span aria-hidden="true">{shown ? "◉" : "◎"}</span>
      </button>
      <CopyButton text={value} label={t("ui.copyWhat", { what: label })} />
    </span>
  );
}
