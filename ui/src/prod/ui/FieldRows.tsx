import type { ReactNode } from "react";

export type FieldRow = {
  readonly label: string;
  readonly value: ReactNode;
  /** Data (an ID, an address, a code): shown in the monospace font. */
  readonly mono?: boolean;
  /** A small action at the end of the row, such as copy. */
  readonly action?: ReactNode;
  readonly testId?: string;
};

/** A card of label / value rows, like the reference's Endpoint, Event and Secret. */
export default function FieldRows({ rows, label }: { rows: readonly FieldRow[]; label?: string }) {
  return (
    <dl className="field-rows" aria-label={label}>
      {rows.map((r) => (
        <div className="field-rows__row" key={r.label}>
          <dt>{r.label}</dt>
          <dd className={r.mono ? "mono" : undefined} data-testid={r.testId}>
            {r.value}
          </dd>
          {r.action && <div className="field-rows__action">{r.action}</div>}
        </div>
      ))}
    </dl>
  );
}
