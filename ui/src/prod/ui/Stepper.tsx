import { useEffect, useState } from "react";
import { useProdT } from "../i18n";

export type StepState = "todo" | "active" | "done" | "failed";

export type Step = {
  readonly key: string;
  readonly label: string;
  readonly state: StepState;
  /** Who or what: "on this device", "HRDF paid", "block". */
  readonly detail?: string;
  /** How long it took, in milliseconds, once done. */
  readonly ms?: number;
  /** When it started, for the elapsed time while it runs (Date.now()). */
  readonly startedAt?: number;
};

/** "7.1 s", kept on one line. */
export const seconds = (ms: number) => `${Math.round(ms / 100) / 10}\u00a0s`;

/** Seconds since `startedAt`, every second, while a step runs. */
export function Elapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <>{`${Math.max(0, Math.round((now - startedAt) / 1000))}\u00a0s`}</>;
}

/**
 * An action's stages in a line (the reference's Signed → Sent → 200 OK): each with its state, who
 * did it and how long it took. The step in progress is announced to screen readers.
 */
export default function Stepper({
  steps,
  label,
  announce = true,
}: {
  steps: readonly Step[];
  label: string;
  /** Announce the step in progress; off when the page already says what is happening. */
  announce?: boolean;
}) {
  const { t } = useProdT();
  const active = steps.find((s) => s.state === "active" || s.state === "failed");
  return (
    <div className="stepper">
      <ol className="stepper__steps" aria-label={label}>
        {steps.map((s) => (
          <li
            key={s.key}
            className={`stepper__step stepper__step--${s.state}`}
            data-state={s.state}
          >
            <span className="stepper__mark" aria-hidden="true">
              {s.state === "done" ? "✓" : s.state === "failed" ? "✕" : ""}
            </span>
            <span className="stepper__label">
              {s.label}
              <span className="visually-hidden">
                {t("ui.step.suffix", { state: t(`ui.step.${s.state}`) })}
              </span>
            </span>
            {(s.detail || s.ms !== undefined || s.startedAt !== undefined) && (
              <span className="stepper__detail">
                {s.detail}
                {s.state === "done" && s.ms !== undefined && <> · {seconds(s.ms)}</>}
                {s.state === "active" && s.startedAt !== undefined && (
                  <>
                    {s.detail ? " · " : ""}
                    <Elapsed startedAt={s.startedAt} />
                  </>
                )}
              </span>
            )}
          </li>
        ))}
      </ol>
      {announce && (
        <p className="visually-hidden" role="status">
          {active
            ? t("ui.step.announce", { label: active.label, state: t(`ui.step.${active.state}`) })
            : ""}
        </p>
      )}
    </div>
  );
}
