import LangToggle from "../../components/LangToggle";
import ThemeToggle from "../../components/ThemeToggle";
import { VaultBar } from "../components/RoleGate";
import { useHistory } from "../history";
import { useProdT } from "../i18n";
import { hrefOf } from "../router";
import type { NetworkId } from "../settings";
import { useConnectedRole } from "../store";
import { Icon } from "../ui/Icon";
import type { Role } from "../vault";
import NetworkPill from "./NetworkPill";
import RoleChip from "./RoleChip";
import SetToggle from "./SetToggle";
import WalletChip from "./WalletChip";

/** How many of the role's actions failed, a link to its activity; nothing when none did. */
function Failed({ role }: { role: Role }) {
  const { t } = useProdT();
  const failed = useHistory(role).filter((e) => e.status === "failed").length;
  if (failed === 0) return null;
  return (
    <a href={hrefOf(role, "activity")} className="statusbar__failed" data-testid="status-failed">
      <Icon name="triangle-alert" />
      {t("shell.failed", { count: failed })}
    </a>
  );
}

/**
 * The status bar, after Metis's (doc/comparisons/METIS_DESIGN.md, "The shell"): on the left the
 * network, the wallet, the role and its vault, and what failed; on the right the synthetic-data
 * notice and the switches. It replaces the header's pills, the vault banner and the footer.
 */
export default function StatusBar({ networkId }: { networkId: NetworkId | null }) {
  const { t } = useProdT();
  const role = useConnectedRole();
  return (
    <footer className="statusbar">
      <div className="statusbar__group">
        {networkId && <NetworkPill networkId={networkId} />}
        {networkId && <WalletChip networkId={networkId} />}
        {role && <RoleChip />}
        {role && <VaultBar role={role} />}
        {role && <Failed role={role} />}
      </div>
      <div className="statusbar__group statusbar__group--end">
        <span className="statusbar__notice" title={t("network.synthetic")}>
          {t("shell.synthetic")}
        </span>
        <LangToggle />
        <ThemeToggle />
        <SetToggle />
      </div>
    </footer>
  );
}
