/*
  A history entry (history.ts) as a row of recent activity (ui/ActivityList.tsx): its status pill,
  what it was, when, how long, and Retry for a payment that failed.
*/
import type { HistoryEntry } from "./history";
import type { ProdKey } from "./i18n";
import type { Activity } from "./ui/ActivityList";
import type { LucideName } from "./ui/Icon";
import type { StatusKind } from "./ui/StatusPill";

type T = (key: ProdKey, values?: Record<string, string | number>) => string;

const KIND: Record<HistoryEntry["status"], StatusKind> = {
  landed: "success",
  file: "progress",
  refused: "neutral",
  failed: "danger",
};

/** "14:32", in the browser's time zone. */
export const timeOf = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** "12 Nov", in the reader's language. */
export const dayOf = (iso: string, lang: string) =>
  new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang, {
    day: "numeric",
    month: "short",
  }).format(new Date(iso));

/** Each kind of event's icon in the feed. */
const ICON: Record<HistoryEntry["circuit"], LucideName> = {
  registerClinic: "user-plus",
  approveResearcher: "user-plus",
  createStudy: "file-text",
  recordVisit: "file-text",
  grantConsent: "shield-check",
  revokeConsent: "x",
  proveEligibility: "check",
  openRequest: "send-horizontal",
  payProofFile: "upload",
};

export function activityOf(
  entry: HistoryEntry,
  t: T,
  onRetry?: (e: HistoryEntry) => void,
  lang = "en",
): Activity {
  const total = Object.values(entry.ms).reduce((a, b) => a + (b ?? 0), 0);
  const what = t(`activity.circuit.${entry.circuit}`);
  return {
    id: entry.id,
    status: KIND[entry.status],
    statusText: t(`activity.status.${entry.status}`),
    label: what,
    ...(entry.subject ? { subject: entry.subject } : {}),
    icon: ICON[entry.circuit] ?? "activity",
    time: timeOf(entry.at),
    day: dayOf(entry.at, lang),
    ...(total > 0 ? { ms: total } : {}),
    ...(entry.status === "failed" && entry.retry && onRetry
      ? { onRetry: () => onRetry(entry) }
      : {}),
  };
}
