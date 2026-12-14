import { useProdT } from "../i18n";
import { Icon, type LucideName } from "./Icon";
import StatusPill, { type StatusKind } from "./StatusPill";
import { seconds } from "./Stepper";

export type Activity = {
  readonly id: string;
  readonly status: StatusKind;
  /** The status chip's text: "on the ledger", "refused", "failed", "file". */
  readonly statusText: string;
  readonly label: string;
  /** When, as shown: "14:32". */
  readonly time: string;
  /** The day, as shown: "24 Nov". */
  readonly day?: string;
  /** What it was about, such as the study's name. */
  readonly subject?: string;
  /** The kind of event's icon. */
  readonly icon?: LucideName;
  /** How long it took, in milliseconds. */
  readonly ms?: number;
  /** For a failed payment: pays the same proof again. */
  readonly onRetry?: () => void;
};

/**
 * The role's activity, after Metis's feed (doc/comparisons/METIS_DESIGN.md): newest first, each
 * event with its icon, what happened, and a grey line with what it was about and when; its status
 * as a chip, and Retry for a payment that failed. Failures are counted in the header.
 */
export default function ActivityList({
  title,
  items,
  empty,
}: {
  title: string;
  items: readonly Activity[];
  empty: string;
}) {
  const { t } = useProdT();
  const failed = items.filter((i) => i.status === "danger").length;
  return (
    <section className="activity" aria-label={title}>
      <header className="activity__header">
        <h2 className="activity__title">{title}</h2>
        {failed > 0 && (
          <span className="activity__count">{t("ui.failedCount", { count: failed })}</span>
        )}
      </header>
      {items.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="feed">
          {items.map((i) => (
            <li key={i.id} className="feed__item" data-status={i.status} data-testid="activity-row">
              <Icon name={i.icon ?? "activity"} className="feed__icon" />
              <div className="feed__body">
                <p className="feed__what">
                  <span className="activity__label">{i.label}</span>
                  <StatusPill kind={i.status}>{i.statusText}</StatusPill>
                </p>
                <p className="feed__meta">
                  {[
                    i.subject,
                    i.day ? `${i.day} ${i.time}` : i.time,
                    i.ms !== undefined ? seconds(i.ms) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {i.onRetry && (
                <button type="button" className="bracketed feed__retry" onClick={i.onRetry}>
                  ↻ {t("ui.retry")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
