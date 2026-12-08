/** The five states a thing can be in, told by shape (doc/comparisons/METIS_DESIGN.md). */
export type RingState = "done" | "failed" | "active" | "partial" | "todo";

/**
 * A state as a ring, after Metis's checkboxes, so colour is never the only signal: filled with a
 * tick when done, crossed when failed, spinning while in progress, half-filled for a partial draft,
 * empty while waiting. Decorative: the text next to it says the state too.
 */
export default function StateRing({
  state,
  size = "md",
}: {
  state: RingState;
  size?: "sm" | "md";
}) {
  return (
    <span className={`ring ring--${state} ring--${size}`} data-ring={state} aria-hidden="true">
      {state === "done" && (
        <svg viewBox="0 0 12 12" focusable="false" aria-hidden="true">
          <path d="M2.5 6.2 5 8.6 9.6 3.6" />
        </svg>
      )}
      {state === "failed" && (
        <svg viewBox="0 0 12 12" focusable="false" aria-hidden="true">
          <path d="M3.5 3.5 8.5 8.5M8.5 3.5 3.5 8.5" />
        </svg>
      )}
      {state === "partial" && (
        <svg viewBox="0 0 12 12" focusable="false" aria-hidden="true">
          <path d="M6 1.5 A4.5 4.5 0 0 0 6 10.5 Z" fill="currentColor" stroke="none" />
        </svg>
      )}
    </span>
  );
}
