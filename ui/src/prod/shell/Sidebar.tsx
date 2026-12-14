import { useEffect } from "react";
import { useProdT } from "../i18n";
import { hrefOf } from "../router";
import { Icon, IsoIcon, type IsoName } from "../ui/Icon";
import type { Role } from "../vault";
import { ICONS, useView, VIEWS, viewKey } from "../views";
import { closeDrawer, sidebarMounted, useSidebar } from "./sidebar";

export type SidebarStudy = { readonly id: string; readonly name: string; readonly count?: number };

/**
 * The role's views as filter cards, each with its isometric icon and a count, then Activity, then
 * the studies in this browser, after Metis's sidebar (doc/comparisons/METIS_DESIGN.md). Only the
 * connected role's page has one, so it only ever lists that role's views.
 */
export default function Sidebar({
  party: role,
  counts = {},
  studies,
}: {
  /** The connected role, whose views these are. */
  party: Role;
  /** A count per view, shown in its card's corner; none shows nothing. */
  counts?: Partial<Record<string, number>>;
  studies?: readonly SidebarStudy[];
}) {
  const { t } = useProdT();
  const view = useView(role);
  const { hidden, drawerOpen } = useSidebar();
  useEffect(sidebarMounted, []);

  const current = (v: string) => (v === view ? ("page" as const) : undefined);
  return (
    <>
      {drawerOpen && (
        <button
          type="button"
          className="sidebar__scrim"
          aria-label={t("shell.sidebar.hide")}
          onClick={closeDrawer}
        />
      )}
      <nav
        id="sidebar"
        className="sidebar"
        aria-label={t("shell.sidebar.label")}
        data-hidden={hidden || undefined}
        data-open={drawerOpen || undefined}
        data-testid="sidebar"
      >
        <ul className="sidebar__cards">
          {VIEWS[role].map((v) => (
            <li key={v}>
              <a
                href={hrefOf(role, v)}
                className="filter-card"
                aria-current={current(v)}
                onClick={closeDrawer}
                data-testid={`view-${v}`}
              >
                <span className="filter-card__top">
                  <IsoIcon name={(ICONS[role] as Record<string, IsoName>)[v] ?? "star"} />
                  {counts[v] !== undefined && (
                    <span className="filter-card__count">{counts[v]}</span>
                  )}
                </span>
                <span className="filter-card__label">{t(viewKey(role, v))}</span>
              </a>
            </li>
          ))}
        </ul>
        <a
          href={hrefOf(role, "activity")}
          className="sidebar__row"
          aria-current={current("activity")}
          onClick={closeDrawer}
          data-testid="view-activity"
        >
          <Icon name="activity" />
          <span>{t("view.activity")}</span>
          {counts.activity !== undefined && (
            <span className="sidebar__count">{counts.activity}</span>
          )}
        </a>
        {studies && studies.length > 0 && (
          <section className="sidebar__studies" aria-labelledby="sidebar-studies">
            <h2 id="sidebar-studies" className="sidebar__heading">
              {t("shell.sidebar.studies")}
            </h2>
            <ul>
              {studies.map((s) => (
                <li key={s.id} className="sidebar__row sidebar__row--study">
                  <span className="sidebar__dot" aria-hidden="true" />
                  <span>{s.name}</span>
                  {s.count !== undefined && <span className="sidebar__count">{s.count}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </nav>
    </>
  );
}
