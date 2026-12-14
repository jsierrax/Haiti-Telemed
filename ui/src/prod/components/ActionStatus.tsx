import type { ActionFailure, ActionResult, Stage } from "../action";
import { type ProdKey, useProdT } from "../i18n";
import { ReconnectWalletButton } from "../WalletPanel";

const KNOWN_REFUSALS = new Set([
  "not the administrator",
  "clinic already registered",
  "study already exists",
  "the threshold must be above 0",
  "not a registered clinic",
  "no such study",
  "consent already given",
  "no active consent for this study",
  "request already answered",
  "answers for this study must use the same visit",
  "no visit on this device",
  "not an approved researcher",
  "researcher already approved",
  "request already opened",
  "no request from an approved researcher",
  "the record does not match a recorded visit",
]);

/** The failure in the reader's language. */
export function useFailureText() {
  const { t } = useProdT();
  return (f: ActionFailure, network = ""): string => {
    if (f.kind === "refused") {
      return KNOWN_REFUSALS.has(f.reason)
        ? t("action.refused", { reason: t(`refusal.${f.reason}` as ProdKey) })
        : t("action.refused", { reason: f.reason });
    }
    if (f.kind === "wallet") {
      return t(`wallet.problem.${f.error.problem}`, { detail: f.error.detail, network });
    }
    if (f.kind === "indexer") return t("action.indexer", { detail: f.detail });
    if (f.kind === "service") return t("action.service", { detail: f.detail });
    if (f.kind === "limit") return t("action.limit");
    return t("action.failed", { detail: f.detail });
  };
}

/** While an action runs, its stage; then what happened, or why it failed. */
export default function ActionStatus({
  stage,
  failure,
  result,
  network,
}: {
  stage: Stage | null;
  failure: ActionFailure | null;
  result: ActionResult | null;
  network: string;
}) {
  const { t } = useProdT();
  const failureText = useFailureText();
  if (stage) {
    return (
      <p className="status" role="status">
        {t(`stage.${stage}`)}
      </p>
    );
  }
  if (failure) {
    return (
      <div className="status status--error" role="alert">
        <p className="status__line">{failureText(failure, network)}</p>
        {failure.kind === "wallet" && (
          <p className="actions-row">
            <ReconnectWalletButton networkId={network} />
          </p>
        )}
      </div>
    );
  }
  if (result?.proofFile) {
    return (
      <p className="status" role="status" data-testid="action-file">
        {t("action.file")}
      </p>
    );
  }
  if (result) {
    const s = (ms: number) => Math.round(ms / 100) / 10;
    return (
      <p className="status" role="status" data-testid="action-done">
        {t("action.done")}{" "}
        <span className="muted">
          {t("action.timing", {
            prove: s(result.ms.proving),
            pay: s(result.ms.paying),
            confirm: s(result.ms.confirming),
          })}
        </span>{" "}
        <code className="break">{result.txId ?? ""}</code>
      </p>
    );
  }
  return null;
}
