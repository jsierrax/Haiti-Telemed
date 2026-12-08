import LedgerPanel from "../components/LedgerPanel";
import { useProdT } from "../i18n";
import { hrefOf, type Route } from "../router";
import type { Settings } from "../settings";
import { lockRole, useConnectedRole } from "../store";
import { Icon, IsoIcon } from "../ui/Icon";
import VaultStatus from "../VaultStatus";
import { ROLE_ICONS } from "../views";
import WalletPanel from "../WalletPanel";

const PARTIES = ["patient", "clinic", "researcher"] as const;

/**
 * The connect screen, after Metis's Preferences dialog (doc/comparisons/METIS_DESIGN.md): one
 * centred card with the name, one line and one sentence, then the roles to connect as, each with
 * its icon and what it does. Beside it, the public ledger at a glance and what this browser holds:
 * the network, the wallet and the storage. Connected, the card says as whom, and that only that
 * role's page opens until the person disconnects. `elsewhere` is another role's page that was
 * asked for.
 */
export default function HomePage({
  settings,
  elsewhere,
}: {
  settings: Settings;
  elsewhere?: Route;
}) {
  const { t } = useProdT();
  const connected = useConnectedRole();
  return (
    <div className="connect">
      <section className="connect__card" aria-labelledby="home-title">
        <h1 id="home-title" className="connect__title">
          <span className="connect__name">Telesphoros</span>
          <span className="connect__line">{t("home.title")}</span>
        </h1>
        <p className="connect__lede">{t("home.hero")}</p>

        <section aria-labelledby="parties-heading">
          <h2 id="parties-heading" className="connect__heading" tabIndex={-1}>
            {t("parties.title")}
          </h2>
          {elsewhere && connected && (
            <p className="notice" role="alert" data-testid="other-role">
              {t("connect.other", { role: t(`parties.${connected}`) })}
            </p>
          )}
          {connected ? (
            <div className="connected" data-testid="connected">
              <IsoIcon name={ROLE_ICONS[connected]} className="iso--lg" />
              <div>
                <p>{t("connect.connected", { role: t(`parties.${connected}`) })}</p>
                <p className="hint">{t("connect.only")}</p>
                <div className="connected__actions">
                  <a href={hrefOf(connected)} className="button button--primary">
                    {t("connect.toPage")}
                  </a>
                  <button type="button" className="bracketed" onClick={() => lockRole()}>
                    {t("connect.disconnect")}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <p className="hint">{t("home.lede")}</p>
              <ul className="role-rows">
                {PARTIES.map((p) => (
                  <li key={p}>
                    <a href={hrefOf(p)} className="role-row">
                      <IsoIcon name={ROLE_ICONS[p]} className="iso--lg" />
                      <span className="role-row__text">
                        <span className="role-row__name">
                          {t("connect.as", { role: t(`parties.${p}`) })}
                        </span>
                        <span className="role-row__hint">{t(`home.${p}`)}</span>
                      </span>
                      <Icon name="chevron-right" />
                    </a>
                  </li>
                ))}
              </ul>
              {settings.adminEnabled && (
                <div className="connect__admin">
                  <a
                    href={hrefOf("admin")}
                    className="connect__admin-link"
                    data-testid="admin-link"
                  >
                    <IsoIcon name={ROLE_ICONS.admin} />
                    <span className="connect__admin-text">
                      <span className="connect__admin-name">{t("home.adminLink")}</span>
                      <span className="connect__admin-hint">{t("home.adminLinkHint")}</span>
                    </span>
                    <Icon name="chevron-right" />
                  </a>
                </div>
              )}
            </>
          )}
        </section>
        <p className="connect__note" role="note">
          {t("network.synthetic")}
        </p>
      </section>

      <div className="connect__aside">
        <LedgerPanel settings={settings} />
        <section className="connect__browser" aria-labelledby="browser-heading">
          <h2 id="browser-heading" className="heading-sm">
            {t("home.browser")}
          </h2>
          <p className="muted">
            {t("network.label")} <strong>{t(`network.${settings.networkId}`)}</strong>.{" "}
            {t("network.contract")} <code className="break">{settings.contractAddress}</code>
          </p>
          <WalletPanel networkId={settings.networkId} />
          <VaultStatus />
        </section>
      </div>
    </div>
  );
}
