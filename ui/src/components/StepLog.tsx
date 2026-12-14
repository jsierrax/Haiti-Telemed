import type { StepReport } from "../lib/api";
import { useT } from "../lib/i18n";

/** Every step run so far, newest first: what it did, who knows what, what became public. */
export default function StepLog({ reports, label }: { reports: StepReport[]; label: string }) {
  const { lang, t } = useT();
  // French puts a space before a semicolon.
  const list = (items: string[]) => items.join(lang === "fr" ? " ; " : "; ");
  if (!reports.length) return null;
  return (
    <ol className="log" reversed aria-label={label}>
      {[...reports].reverse().map((r) => (
        <li key={r.seq ?? r.title} className={`log__item${r.ok ? "" : " log__item--refused"}`}>
          <h3 className="log__title">
            {r.title}
            {!r.ok && <span className="tag">{t("log.refused")}</span>}
          </h3>
          <ul className="log__actions">
            {r.actions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          {r.knowledge.length > 0 && (
            <dl className="log__knows">
              {r.knowledge.map((k) => (
                <div key={k.party}>
                  <dt>{k.party}</dt>
                  <dd>{list(k.knows)}</dd>
                </div>
              ))}
              <div>
                <dt>{t("log.publicLedger")}</dt>
                <dd>{list(r.public)}</dd>
              </div>
            </dl>
          )}
          {r.txIds.length > 0 && (
            <p className="log__tx">
              {r.txIds.map((tx) => (
                <code key={tx}>tx {tx.length > 24 ? `${tx.slice(0, 24)}…` : tx}</code>
              ))}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
