import { useEffect, useRef } from "react";
import { useProdT } from "../i18n";

const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");

/**
 * The one bright button of an action, with ⌘↵ (Ctrl↵ elsewhere) to press it from anywhere on the
 * page while it is enabled. Only one should be on screen at a time.
 */
export default function PrimaryButton({
  children,
  onPress,
  disabled = false,
  shortcut = true,
}: {
  children: string;
  onPress: () => void;
  disabled?: boolean;
  shortcut?: boolean;
}) {
  const { t } = useProdT();
  const press = useRef(onPress);
  press.current = onPress;

  useEffect(() => {
    if (!shortcut || disabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        press.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut, disabled]);

  const keys = isMac() ? ["⌘", "↵"] : ["Ctrl", "↵"];
  return (
    <div className="primary-row">
      {shortcut && (
        <span className="shortcut" aria-hidden="true">
          {keys.map((k) => (
            <kbd key={k}>{k}</kbd>
          ))}{" "}
          {t("ui.toSend")}
        </span>
      )}
      <button
        type="button"
        className="button button--primary"
        disabled={disabled}
        aria-keyshortcuts={shortcut ? (isMac() ? "Meta+Enter" : "Control+Enter") : undefined}
        onClick={onPress}
      >
        {children}
      </button>
    </div>
  );
}
