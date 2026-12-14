import { useEffect, useState } from "react";
import { useProdT } from "../i18n";

/** Copies `text`, and says so for a moment (also to screen readers). */
export default function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useProdT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label ?? t("ui.copy")}
      title={label ?? t("ui.copy")}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        );
      }}
    >
      <span aria-hidden="true">{copied ? "✓" : "⧉"}</span>
      <span className="visually-hidden" role="status">
        {copied ? t("ui.copied") : ""}
      </span>
    </button>
  );
}
