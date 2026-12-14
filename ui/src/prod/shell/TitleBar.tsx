import type { ReactNode } from "react";
import { useProdT } from "../i18n";
import { hrefOf } from "../router";
import { Icon } from "../ui/Icon";
import { toggleSidebar, useSidebar } from "./sidebar";

/**
 * The title bar, after Metis's: the mark, then where you are as a breadcrumb, "Telesphoros / Clinic
 * / Today". The button before the mark shows or hides the sidebar, while the page has one.
 */
export default function TitleBar({
  subtitle,
  view,
  children,
}: {
  /** The role or the page: "Clinic", "Connect". */
  subtitle: string;
  /** The view's name, on a role's page. */
  view?: string | undefined;
  /** On the right: Quick Find. */
  children?: ReactNode;
}) {
  const { t } = useProdT();
  const sidebar = useSidebar();
  const shown = sidebar.present && !sidebar.hidden;
  return (
    <header className="titlebar">
      {sidebar.present && (
        <button
          type="button"
          className="icon-button"
          aria-controls="sidebar"
          aria-expanded={sidebar.drawerOpen || shown}
          aria-label={
            shown || sidebar.drawerOpen ? t("shell.sidebar.hide") : t("shell.sidebar.show")
          }
          title={shown ? t("shell.sidebar.hide") : t("shell.sidebar.show")}
          onClick={toggleSidebar}
          data-testid="sidebar-toggle"
        >
          <Icon name="menu" />
        </button>
      )}
      <a href={hrefOf("home")} className="brand">
        <span className="brand__mark" aria-hidden="true">
          T
        </span>
        <span className="brand__name">Telesphoros</span>
      </a>
      <span className="titlebar__sep" aria-hidden="true">
        /
      </span>
      <span className="titlebar__crumb" data-testid="page-subtitle">
        {subtitle}
      </span>
      {view && (
        <>
          <span className="titlebar__sep" aria-hidden="true">
            /
          </span>
          <span className="titlebar__crumb titlebar__crumb--view" data-testid="page-view">
            {view}
          </span>
        </>
      )}
      <span className="titlebar__grow" />
      {children}
    </header>
  );
}
