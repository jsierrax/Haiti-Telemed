import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";

export type Tab = { readonly key: string; readonly label: string; readonly content: ReactNode };

/** Tabs that screen readers know as tabs: the arrow keys move between them, Tab goes to the panel. */
export default function Tabs({
  tabs,
  label,
  aside,
}: {
  tabs: readonly Tab[];
  label: string;
  aside?: ReactNode;
}) {
  const id = useId();
  const [selected, setSelected] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (e: KeyboardEvent) => {
    const to =
      e.key === "ArrowRight"
        ? (selected + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (selected - 1 + tabs.length) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    setSelected(to);
    refs.current[to]?.focus();
  };
  const current = tabs[selected];
  return (
    <div className="tabs-box">
      <div className="tabs-box__bar">
        <div className="tabs-box__list" role="tablist" aria-label={label}>
          {tabs.map((tab, i) => (
            <button
              key={tab.key}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${i}`}
              aria-selected={i === selected}
              aria-controls={`${id}-panel`}
              tabIndex={i === selected ? 0 : -1}
              className="tabs-box__tab"
              onClick={() => setSelected(i)}
              onKeyDown={move}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {aside}
      </div>
      <div
        className="tabs-box__panel"
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-tab-${selected}`}
      >
        {current?.content}
      </div>
    </div>
  );
}
