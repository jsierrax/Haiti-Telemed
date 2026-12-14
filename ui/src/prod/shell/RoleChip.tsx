import { useProdT } from "../i18n";
import { hrefOf } from "../router";
import { lockRole, useConnectedRole } from "../store";

/** In the header: the role this tab is connected as, its page, and a way to disconnect. */
export default function RoleChip() {
  const { t } = useProdT();
  const role = useConnectedRole();
  if (!role) return null;
  const disconnect = () => {
    lockRole();
    window.location.hash = hrefOf("home");
  };
  return (
    <span className="role-chip" data-testid="role-chip">
      <a href={hrefOf(role)}>{t(`parties.${role}`)}</a>
      <button type="button" className="link-button" onClick={disconnect}>
        {t("connect.disconnect")}
      </button>
    </span>
  );
}
