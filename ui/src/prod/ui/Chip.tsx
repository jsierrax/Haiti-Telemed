import type { ReactNode } from "react";
import { Icon, type LucideName } from "./Icon";

/**
 * A row's small grey label: a time, a study, a duration (doc/comparisons/METIS_DESIGN.md). "ledger"
 * is the one chip in the accent colour: it marks what is public on the ledger, like Metis's
 * Notarized chip. "failed" is in the failure colour, with its tinted background.
 */
export type ChipKind = "plain" | "box" | "ledger" | "failed";

export default function Chip({
  kind = "plain",
  icon,
  mono = false,
  title,
  children,
}: {
  kind?: ChipKind;
  icon?: LucideName;
  /** Data (an ID, a duration) in the monospace font. */
  mono?: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`chip chip--${kind}${mono ? " chip--mono" : ""}`}
      title={title}
      data-chip={kind}
    >
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}
