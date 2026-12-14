import { useSyncExternalStore } from "react";
import { readUrlOf } from "../chain/read";
import { useProdT } from "../i18n";
import type { Settings } from "../settings";
import { useLedger } from "../store";
import { studyNameOf } from "../studies";
import StatTile from "../ui/StatTile";
import { toHex } from "../vault";
import { currentConnection, subscribeConnection } from "../wallet";

const count = (n: bigint | number) => Number(n).toLocaleString();

/**
 * The contract's public ledger at a glance, as anyone can read it: how many clinics, researchers,
 * studies, visits, consents, requests and answers, and each study's rule. Counts only: nothing
 * here says who.
 */
export default function LedgerPanel({ settings }: { settings: Settings }) {
  const { t } = useProdT();
  const connection = useSyncExternalStore(subscribeConnection, currentConnection);
  const url = readUrlOf(settings, connection);
  const { ledger, error } = useLedger(url, settings.contractAddress);
  const studies = ledger ? [...ledger.studies] : [];

  return (
    <section className="ledger-panel" aria-labelledby="ledger-heading">
      <header className="ledger-panel__header">
        <h2 id="ledger-heading" className="ledger-panel__title">
          {t("ledger.title")}
        </h2>
        <span className="ledger-panel__live">{ledger ? t("ledger.live") : "—"}</span>
      </header>
      {!url && <p className="muted">{t("ledger.noReader")}</p>}
      {url && error && (
        <p className="muted" title={error}>
          {t("ledger.unreadable")}
        </p>
      )}
      {url && !error && (
        <>
          <dl className="stats" data-testid="ledger-stats">
            <StatTile
              label={t("ledger.clinics")}
              value={ledger ? count(ledger.registered.size()) : "…"}
            />
            <StatTile
              label={t("ledger.researchers")}
              value={ledger ? count(ledger.approved.size()) : "…"}
            />
            <StatTile
              label={t("ledger.visits")}
              value={ledger ? count(ledger.visits.firstFree()) : "…"}
            />
            <StatTile
              label={t("ledger.consents")}
              value={ledger ? count(ledger.consents.size()) : "…"}
            />
            <StatTile
              label={t("ledger.requests")}
              value={ledger ? count(ledger.requests.size()) : "…"}
            />
            <StatTile
              label={t("ledger.answers")}
              value={ledger ? count(ledger.answers.size()) : "…"}
            />
          </dl>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t("ledger.study")}</th>
                  <th scope="col" className="num">
                    {t("ledger.rule")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {studies.length === 0 ? (
                  <tr>
                    <td colSpan={2} className="muted">
                      {ledger ? t("admin.studies.none") : "…"}
                    </td>
                  </tr>
                ) : (
                  studies.map(([id, s]) => (
                    <tr key={toHex(id)}>
                      <td className="text">{studyNameOf(id)}</td>
                      <td className="num">≥ {String(s.glucoseThreshold)} mg/dL</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="hint">{t("ledger.hint")}</p>
        </>
      )}
    </section>
  );
}
