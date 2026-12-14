import { type ReactNode, useId, useState } from "react";
import { Icon } from "./Icon";
import StateRing, { type RingState } from "./StateRing";

/**
 * A group of rows with its title and count, after Metis's sections ("Morning 2", "FIU diabetes
 * 2026 5 · 2 yes · 2 no"): its title folds and unfolds the rows.
 */
export function ItemSection({
  title,
  count,
  aside,
  children,
  testId,
}: {
  title: string;
  count?: number;
  /** On the right of the title: totals. */
  aside?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <section className="item-section" aria-labelledby={`${id}-title`} data-testid={testId}>
      <h3 className="item-section__header">
        <button
          type="button"
          id={`${id}-title`}
          className="item-section__toggle"
          aria-expanded={open}
          aria-controls={`${id}-rows`}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name="chevron-down" className={open ? "" : "icon--closed"} />
          <span>{title}</span>
          {count !== undefined && <span className="item-section__count">{count}</span>}
        </button>
        {aside !== undefined && <span className="item-section__aside">{aside}</span>}
      </h3>
      <ul id={`${id}-rows`} className="item-list" hidden={!open}>
        {children}
      </ul>
    </section>
  );
}

/**
 * One row: its state as a ring, what it is, then chips (time, study, duration). Choosing it opens
 * its details; `end` holds what sits at the right, such as the On the ledger chip or Retry, which
 * stay separate buttons.
 */
export function ItemRow({
  state,
  title,
  stateText,
  chips,
  end,
  selected = false,
  onSelect,
  testId = "item-row",
}: {
  state: RingState;
  title: ReactNode;
  /** The state in words, for screen readers: the ring is only drawn. */
  stateText: string;
  chips?: ReactNode;
  end?: ReactNode;
  selected?: boolean;
  onSelect?: () => void;
  testId?: string;
}) {
  const main = (
    <>
      <StateRing state={state} />
      <span className="item-row__title">{title}</span>
      <span className="visually-hidden">: {stateText}</span>
      {chips && <span className="item-row__chips">{chips}</span>}
    </>
  );
  return (
    <li
      className="item-row"
      data-state={state}
      data-selected={selected || undefined}
      data-testid={testId}
    >
      {onSelect ? (
        <button
          type="button"
          className="item-row__main"
          aria-expanded={selected}
          aria-controls="detail-panel"
          onClick={onSelect}
        >
          {main}
        </button>
      ) : (
        <span className="item-row__main">{main}</span>
      )}
      {end && <span className="item-row__end">{end}</span>}
    </li>
  );
}

/** "+ New visit": the last row of a section, which starts its action. */
export function AddRow({
  children,
  onAdd,
  href,
}: {
  children: string;
  onAdd?: () => void;
  href?: string;
}) {
  return (
    <li className="item-row item-row--add">
      {href ? (
        <a className="item-row__main" href={href}>
          <Icon name="plus" />
          {children}
        </a>
      ) : (
        <button type="button" className="item-row__main" onClick={onAdd}>
          <Icon name="plus" />
          {children}
        </button>
      )}
    </li>
  );
}

/** A view's heading, as in Metis: its icon in a badge, its title, and one line under it. */
export function ViewHead({
  icon,
  title,
  lede,
}: {
  icon: ReactNode;
  title: string;
  lede?: ReactNode;
}) {
  return (
    <header className="view-head">
      <h1 className="view-head__title">
        <span className="view-head__badge" aria-hidden="true">
          {icon}
        </span>
        {title}
      </h1>
      {lede && <p className="view-head__lede">{lede}</p>}
    </header>
  );
}
