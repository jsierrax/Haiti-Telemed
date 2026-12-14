import { useProdT } from "../i18n";
import StateRing, { type RingState } from "./StateRing";
import { Elapsed, type Step, seconds } from "./Stepper";

const RING: Record<Step["state"], RingState> = {
  todo: "todo",
  active: "active",
  done: "done",
  failed: "failed",
};

/**
 * An action's stages down the detail panel, like Metis's team thread: each with its ring, who did it
 * and how long it took, the one running with its elapsed time. The step in progress is announced
 * to screen readers.
 */
export default function Timeline({
  steps,
  label,
  announce = true,
}: {
  steps: readonly Step[];
  label: string;
  announce?: boolean;
}) {
  const { t } = useProdT();
  const active = steps.find((s) => s.state === "active" || s.state === "failed");
  return (
    <div className="timeline" data-testid="timeline">
      <ol aria-label={label}>
        {steps.map((s) => (
          <li
            key={s.key}
            className={`timeline__step timeline__step--${s.state}`}
            data-state={s.state}
          >
            <StateRing state={RING[s.state]} />
            <span className="timeline__text">
              <span className="timeline__label">
                {s.label}
                <span className="visually-hidden">
                  {t("ui.step.suffix", { state: t(`ui.step.${s.state}`) })}
                </span>
              </span>
              {s.detail && <span className="timeline__who">{s.detail}</span>}
            </span>
            <span className="timeline__time">
              {s.state === "done" && s.ms !== undefined && seconds(s.ms)}
              {s.state === "active" && s.startedAt !== undefined && (
                <Elapsed startedAt={s.startedAt} />
              )}
            </span>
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
