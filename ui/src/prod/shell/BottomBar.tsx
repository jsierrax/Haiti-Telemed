import { useProdT } from "../i18n";
import { hrefOf } from "../router";
import { IsoIcon, type IsoName } from "../ui/Icon";
import type { Role } from "../vault";
import { ICONS, useView, VIEWS, viewKey } from "../views";

/**
 * On a phone, the role's views as a bar of tabs at the bottom of the screen, after Metis's Android
 * plan (doc/comparisons/METIS_DESIGN.md, "On a phone"): one tap to each, the current one marked.
 * Hidden on a computer, where the sidebar shows the same views.
 */
export default function BottomBar({ party }: { party: Role }) {
  const { t } = useProdT();
  const view = useView(party);
  return (
    <nav className="bottombar" aria-label={t("shell.tabs.label")}>
      {VIEWS[party].map((v) => (
        <a
          key={v}
          href={hrefOf(party, v)}
          className="bottombar__tab"
          aria-current={v === view ? "page" : undefined}
          data-testid={`tab-${v}`}
        >
          <span className="bottombar__pill">
            <IsoIcon name={(ICONS[party] as Record<string, IsoName>)[v] ?? "star"} />
          </span>
          {t(viewKey(party, v))}
        </a>
      ))}
    </nav>
  );
}
