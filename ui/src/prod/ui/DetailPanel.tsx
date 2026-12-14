import { type ReactNode, useEffect, useRef } from "react";
import { useProdT } from "../i18n";
import { Icon, IsoIcon, type IsoName } from "./Icon";

/**
 * The details of the chosen row, after Metis's panel (doc/comparisons/METIS_DESIGN.md): it comes in
 * from the right beside the list (without moving for people who ask for less motion), and fills the
 * screen on a phone. Escape or its close button closes it.
 */
export function DetailPanel({
  title,
  subtitle,
  onClose,
  focusOnOpen = false,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** Move the keyboard's focus to the panel when it opens: when the person opened it. */
  focusOnOpen?: boolean;
  children: ReactNode;
}) {
  const { t } = useProdT();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnOpen) heading.current?.focus();
  }, [focusOnOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <aside
      id="detail-panel"
      className="detail-panel"
      aria-labelledby="detail-panel-title"
      data-testid="detail-panel"
    >
      <div className="detail-panel__tools">
        <button
          type="button"
          className="icon-button"
          aria-label={t("ui.detail.close")}
          title={t("ui.detail.close")}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <h2 id="detail-panel-title" className="detail-panel__title" tabIndex={-1} ref={heading}>
        {title}
        {subtitle && <span className="detail-panel__subtitle"> · {subtitle}</span>}
      </h2>
      {children}
    </aside>
  );
}

/** A labelled part of the panel: "Properties", "Timeline", "What went public". */
export function DetailSection({
  title,
  aside,
  children,
  testId,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="detail-section" aria-label={title} data-testid={testId}>
      <h3 className="detail-section__title">
        {title}
        {aside !== undefined && <span className="detail-section__aside">{aside}</span>}
      </h3>
      {children}
    </section>
  );
}

export type Property = {
  readonly key: string;
  readonly icon: IsoName;
  readonly label: string;
  readonly value: ReactNode;
  /** The status tile, whose value reads in the text colour. */
  readonly strong?: boolean;
};

/** Metis's property tiles: an icon, a label and a value, two to a row. */
export function PropertyTiles({ items }: { items: readonly Property[] }) {
  return (
    <dl className="tiles">
      {items.map((p) => (
        <div key={p.key} className={`tile${p.strong ? " tile--strong" : ""}`}>
          <IsoIcon name={p.icon} />
          <div>
            <dt className="tile__label">{p.label}</dt>
            <dd className="tile__value">{p.value}</dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

/** The list and, when a row is chosen, its panel beside it. */
export function ViewLayout({
  panel,
  centered = false,
  children,
}: {
  panel?: ReactNode;
  /** Center the primary column when there is only one section (no panel beside it). */
  centered?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="view-layout"
      data-panel={panel ? true : undefined}
      data-centered={centered ? true : undefined}
    >
      <div className="view-layout__list">{children}</div>
      {panel}
    </div>
  );
}
