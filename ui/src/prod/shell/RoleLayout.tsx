import type { ReactNode } from "react";

/** A role's page: its sidebar of views, then the view (doc/comparisons/METIS_DESIGN.md). */
export default function RoleLayout({
  sidebar,
  bottomBar,
  children,
}: {
  sidebar: ReactNode;
  /** On a phone, the views as tabs at the bottom instead of the sidebar's drawer. */
  bottomBar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="role-layout" data-tabs={bottomBar ? true : undefined}>
      {sidebar}
      <div className="role-layout__content">{children}</div>
      {bottomBar}
    </div>
  );
}
