import StateRing, { type RingState } from "./StateRing";

export type StatusKind = "success" | "danger" | "progress" | "neutral";

const RING: Record<StatusKind, RingState> = {
  success: "done",
  danger: "failed",
  progress: "active",
  neutral: "todo",
};

/** A status as a chip with its state's ring, so it doesn't rely on colour alone. */
export default function StatusPill({ kind, children }: { kind: StatusKind; children: string }) {
  return (
    <span className={`status-pill status-pill--${kind}`} data-kind={kind}>
      <StateRing state={RING[kind]} size="sm" /> {children}
    </span>
  );
}
