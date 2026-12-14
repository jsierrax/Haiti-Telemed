import { useProdT } from "../i18n";
import CopyButton from "./CopyButton";
import Tabs from "./Tabs";

export type InspectorItem = { readonly label: string; readonly value: string };

/**
 * What an action did, in three tabs: what went on the ledger (public), what stayed on this device
 * (private), and the transaction itself.
 */
export default function Inspector({
  publicItems,
  privateItems,
  transaction,
}: {
  publicItems: readonly InspectorItem[];
  privateItems: readonly InspectorItem[];
  transaction: {
    readonly id: string | null;
    readonly bytes: number | null;
    readonly hex: string | null;
  };
}) {
  const { t, lang } = useProdT();
  const list = (items: readonly InspectorItem[], empty: string) =>
    items.length === 0 ? (
      <p className="muted">{empty}</p>
    ) : (
      <dl className="inspector__list">
        {items.map((i) => (
          <div key={i.label}>
            <dt>{i.label}</dt>
            <dd className="mono">{i.value}</dd>
          </div>
        ))}
      </dl>
    );
  return (
    <Tabs
      label={t("ui.inspector")}
      tabs={[
        { key: "public", label: t("ui.public"), content: list(publicItems, t("ui.nothingPublic")) },
        {
          key: "private",
          label: t("ui.private"),
          content: list(privateItems, t("ui.nothingPrivate")),
        },
        {
          key: "transaction",
          label: t("ui.transaction"),
          content: (
            <dl className="inspector__list">
              <div>
                <dt>{t("ui.txId")}</dt>
                <dd className="mono">{transaction.id ?? t("ui.notSubmitted")}</dd>
              </div>
              <div>
                <dt>{t("ui.txSize")}</dt>
                <dd className="mono">
                  {transaction.bytes === null
                    ? "—"
                    : t("ui.bytes", {
                        count: new Intl.NumberFormat(lang).format(transaction.bytes),
                      })}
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
          ),
        },
      ]}
    />
  );
}
