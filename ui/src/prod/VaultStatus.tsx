import { useEffect, useState } from "react";
import { useProdT } from "./i18n";
import { entryNames, VaultError } from "./vault";

type State =
  | { readonly kind: "opening" }
  | { readonly kind: "ready"; readonly count: number }
  | { readonly kind: "error"; readonly error: VaultError };

/** Whether this browser can keep the party's secrets: the vault opens, or why it can't. */
export default function VaultStatus() {
  const { t, tc } = useProdT();
  const [state, setState] = useState<State>({ kind: "opening" });

  useEffect(() => {
    let live = true;
    entryNames()
      .then((names) => live && setState({ kind: "ready", count: names.length }))
      .catch((err) => {
        const error = err instanceof VaultError ? err : new VaultError("unavailable", String(err));
        if (live) setState({ kind: "error", error });
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className="section" aria-labelledby="vault-heading">
      <h2 id="vault-heading" className="heading">
        {t("vault.title")}
      </h2>
      {state.kind === "opening" && <p className="muted">{t("vault.opening")}</p>}
      {state.kind === "ready" && (
        <p data-testid="vault-ready">
          {t("vault.ready")} <span className="muted">{tc("vault.count", state.count)}</span>
        </p>
      )}
      {state.kind === "error" && (
        <p className="status status--error" role="alert">
          {t(`vault.problem.${state.error.problem}`, { detail: state.error.detail })}
        </p>
      )}
    </section>
  );
}
