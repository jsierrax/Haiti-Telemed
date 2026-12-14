import { useProdT } from "../i18n";
import type { NetworkId } from "../settings";

/**
 * Which network the page is built for, always in view (in the reference design, "Test mode"). Its
 * tooltip and its accessible name carry the synthetic-data reminder.
 */
export default function NetworkPill({ networkId }: { networkId: NetworkId }) {
  const { t } = useProdT();
  const name = t(`shell.network.${networkId}`);
  return (
    <span
      className={`pill ${networkId === "undeployed" ? "pill--progress" : "pill--success"}`}
      title={t("network.synthetic")}
      data-testid="network-pill"
    >
      <span className="pill__dot" aria-hidden="true" />
      <span>
        {name}
        <span className="visually-hidden"> · {t("network.synthetic")}</span>
      </span>
    </span>
  );
}
