/*
  An action's state (action.ts, useAction) as the stepper's four steps: Built → Proved → Paid →
  On the ledger, with who did each and how long it took.
*/
import { type ActionResult, STAGES, type Stage, type StageTimes } from "./action";
import type { ProdKey } from "./i18n";
import type { Payer, Prover } from "./settings";
import type { Step } from "./ui/Stepper";

type T = (key: ProdKey, values?: Record<string, string | number>) => string;

const PROVED_BY: Record<Prover, ProdKey> = {
  device: "steps.by.device",
  wallet: "steps.by.wallet",
  service: "steps.by.service",
};
const PAID_BY: Record<Payer, ProdKey> = {
  own: "steps.by.own",
  hrdf: "steps.by.hrdf",
  researcher: "steps.by.researcher",
};

export type ActionState = {
  readonly stage: Stage | null;
  readonly startedAt: StageTimes;
  readonly failedAt: Stage | null;
  readonly result: ActionResult | null;
};

/** The steps, or null before the first action. */
export function stepsOf(
  a: ActionState,
  plan: { prover: Prover; payer: Payer },
  t: T,
): Step[] | null {
  const started = a.stage !== null || a.result !== null || a.failedAt !== null;
  if (!started) return null;
  const at = (s: Stage) => STAGES.indexOf(s);
  const current = a.stage ?? a.failedAt;
  const file = a.result?.proofFile !== null && a.result?.proofFile !== undefined;
  const detail: Record<Stage, string> = {
    building: t("steps.by.page"),
    proving: t(PROVED_BY[a.result?.prover ?? plan.prover]),
    paying: t(PAID_BY[a.result?.payer ?? plan.payer]),
    confirming: t("steps.by.block"),
  };
  return STAGES.map((s) => {
    let state: Step["state"];
    if (a.result) state = file && at(s) >= at("paying") ? "todo" : "done";
    else if (a.failedAt)
      state = at(s) < at(a.failedAt) ? "done" : at(s) === at(a.failedAt) ? "failed" : "todo";
    else state = current && at(s) < at(current) ? "done" : s === current ? "active" : "todo";
    const step: Step = {
      key: s,
      label: t(`steps.${s}`),
      state,
      detail: file && s === "paying" ? t("steps.waitingResearcher") : detail[s],
      ...(a.result && !file ? { ms: a.result.ms[s] } : {}),
      ...(a.result && file && at(s) < at("paying") ? { ms: a.result.ms[s] } : {}),
      ...(state === "active" && a.startedAt[s] !== undefined ? { startedAt: a.startedAt[s] } : {}),
    };
    return step;
  });
}
