import { useState } from "react";
import { useProdT } from "./i18n";
import type { Prover } from "./settings";

const STORAGE_PREFIX = "telesphoros:prover:";

/** The default: the device when the build offers it, otherwise the build's first option. */
export const defaultProver = (offered: readonly Prover[]): Prover =>
  offered.includes("device") ? "device" : (offered[0] ?? "device");

/** Reads a previously saved prover choice for this role, falling back to `defaultProver`. */
export function loadSavedProver(offered: readonly Prover[], role: string): Prover {
  try {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}${role}`) as Prover | null;
    if (saved && offered.includes(saved)) return saved;
  } catch {
    // Storage may be unavailable in private browsing or restricted contexts.
  }
  return defaultProver(offered);
}

/** React state for a role's prover choice, persisted in localStorage across reloads. */
export function useSavedProver(
  offered: readonly Prover[],
  role: string,
): [Prover, (next: Prover) => void] {
  const [prover, setProverState] = useState<Prover>(() => loadSavedProver(offered, role));
  const setProver = (next: Prover) => {
    setProverState(next);
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${role}`, next);
    } catch {
      // Ignore storage quota / privacy-mode errors.
    }
  };
  return [prover, setProver];
}

/**
 * Who proves, among the options this build offers (VITE_PROVERS). Each says what it means for the
 * private inputs; with a single option there is nothing to choose and it isn't shown.
 */
export default function ProverChoice({
  offered,
  value,
  onChange,
  walletConnected,
}: {
  offered: readonly Prover[];
  value: Prover;
  onChange: (p: Prover) => void;
  walletConnected: boolean;
}) {
  const { t } = useProdT();
  if (offered.length < 2) return null;
  return (
    <fieldset className="choices">
      <legend className="label">{t("prover.legend")}</legend>
      {offered.map((p) => (
        <label key={p} className="choice">
          <input
            type="radio"
            name="prover"
            value={p}
            checked={value === p}
            disabled={p === "wallet" && !walletConnected}
            onChange={() => onChange(p)}
          />{" "}
          <span>
            <strong>{t(`prover.${p}`)}</strong>{" "}
            <span className="muted">{t(`prover.${p}.hint`)}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
