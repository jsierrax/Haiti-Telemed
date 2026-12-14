import { useProdT } from "../i18n";
import CopyButton from "./CopyButton";
import { DetailSection } from "./DetailPanel";
import type { InspectorItem } from "./Inspector";

/**
 * What an action did, as sections of the detail panel (doc/comparisons/METIS_DESIGN.md): what went
 * on the ledger, each value with a copy button; what stayed on this device, marked "never sent";
 * and the transaction itself, folded.
 */
export default function Disclosure({
  publicItems,
  privateItems,
  transaction,
  future = false,
}: {
  publicItems: readonly InspectorItem[];
  privateItems: readonly InspectorItem[];
  transaction?: {
    readonly id: string | null;
    readonly bytes: number | null;
    readonly hex: string | null;
  };
  /** Before the action runs: "what will go public". */
  future?: boolean;
}) {
  const { t, lang } = useProdT();
  return (
    <>
      <DetailSection
        title={future ? t("ui.willGoPublic") : t("ui.wentPublic")}
        testId="went-public"
      >
        {publicItems.length === 0 ? (
          <p className="muted">{t("ui.nothingPublic")}</p>
        ) : (
          <dl className="kv-card">
            {publicItems.map((i) => (
              <div key={i.label}>
                <dt>{i.label}</dt>
                <dd className="mono">{i.value}</dd>
                <CopyButton text={i.value} label={t("ui.copyWhat", { what: i.label })} />
              </div>
            ))}
          </dl>
        )}
      </DetailSection>
      <DetailSection
        title={future ? t("ui.willStayHere") : t("ui.stayedHere")}
        testId="stayed-here"
      >
        {privateItems.length === 0 ? (
          <p className="muted">{t("ui.nothingPrivate")}</p>
        ) : (
          <dl className="kv-card">
            {privateItems.map((i) => (
              <div key={i.label}>
                <dt>{i.label}</dt>
                <dd className="mono">{i.value}</dd>
                <span className="never-sent">{t("ui.neverSent")}</span>
              </div>
            ))}
          </dl>
        )}
      </DetailSection>
      {transaction && (
        <details className="detail-section detail-section--folded" data-testid="transaction">
          <summary className="detail-section__title">{t("ui.transaction")}</summary>
          <dl className="kv-card">
            <div>
              <dt>{t("ui.txId")}</dt>
              <dd className="mono">{transaction.id ?? t("ui.notSubmitted")}</dd>
            </div>
            <div>
              <dt>{t("ui.txSize")}</dt>
              <dd className="mono">
                {transaction.bytes === null
                  ? "—"
                  : t("ui.bytes", { count: new Intl.NumberFormat(lang).format(transaction.bytes) })}
              </dd>
            </div>
            {transaction.hex && (
              <div>
                <dt>{t("ui.txRaw")}</dt>
                <dd>
                  <CopyButton
                    text={transaction.hex}
                    label={t("ui.copyWhat", { what: t("ui.txRaw") })}
                  />
                </dd>
              </div>
            )}
          </dl>
        </details>
      )}
    </>
  );
}
