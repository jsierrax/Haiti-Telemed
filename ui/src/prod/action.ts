/*
  One action that writes to the ledger (doc/PREPROD_UI_FLOW.md, "One action"): build the call in
  the page, prove it with the person's choice, pay and submit, then wait until the ledger shows it.
  The page shows each stage, since a proof can take minutes.

  It reports what the new screens show (doc/PREPROD_WEB_APP_DESIGN.md, "What the logic needs to
  report"): who proved and who paid, the transaction and its size, what went public and what stayed
  private, and each action in the party's history. A payment that fails keeps its proof, so it can
  be paid again without proving again.
*/

import type { Ledger } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import type { PrivateState } from "@telesphoros/contract/witnesses";
import { useState } from "react";
import { buildCall, type CircuitName, proveCall, RefusedError } from "./chain/call";
import { payWithHrdf, ServiceError } from "./chain/hrdf";
import { IndexerError, type IndexerSource } from "./chain/indexer";
import { payWithWallet } from "./chain/pay";
import { openProver } from "./chain/provers";
import { waitForLedger } from "./chain/read";
import { type Disclosure, disclosureOf } from "./disclosure";
import { addHistory, type HistoryEntry, newHistoryId, type Party, updateHistory } from "./history";
import { hasLanded, type Landing } from "./landing";
import { makeProofFile, type ProofFile } from "./proofFile";
import type { Payer, Prover, Settings } from "./settings";
import { type Connection, toWalletError, WalletError } from "./wallet";

export type Stage = "building" | "proving" | "paying" | "confirming";
export const STAGES: readonly Stage[] = ["building", "proving", "paying", "confirming"];

export type ActionRequest = {
  readonly circuit: CircuitName;
  readonly args: readonly unknown[];
  readonly privateState: PrivateState;
  /** What the action changes on the ledger, to tell when it has landed. */
  readonly landing: Landing;
  /** What the person would call it in their history, such as the study's name. */
  readonly subject?: string;
  /** For openRequest: the request's secret, shown in the inspector as private. */
  readonly requestSecret?: Uint8Array;
};

export type ActionContext = {
  readonly settings: Settings;
  readonly connection: Connection | null;
  readonly prover: Prover;
  /** Where to read the ledger (chain/read.ts). */
  readonly readUrl: IndexerSource;
  /** Who pays: the person's own wallet unless said otherwise. */
  readonly payer?: Payer;
};

export type ActionResult = {
  /** Null when the researcher pays: the action is then a proof file, not yet on the ledger. */
  readonly txId: string | null;
  readonly ledger: Ledger | null;
  readonly proofFile: ProofFile | null;
  /** How long each stage took, in milliseconds. */
  readonly ms: Readonly<Record<Stage, number>>;
  readonly prover: Prover;
  readonly payer: Payer;
  /** The proven transaction, as sent to be paid, and its size in bytes. */
  readonly provenHex: string;
  readonly bytes: number;
  /** What went public, and what stayed on this device. */
  readonly disclosure: Disclosure;
};

/** Why an action failed, in a form the page can translate. */
export type ActionFailure =
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "wallet"; readonly error: WalletError }
  | { readonly kind: "indexer"; readonly detail: string }
  | { readonly kind: "service"; readonly detail: string }
  /** HRDF has paid for all it can today: the patient can try tomorrow or choose another payer. */
  | { readonly kind: "limit" }
  | { readonly kind: "failed"; readonly detail: string };

/** The payment failed after the proof was made: the proof is kept, to pay it again. */
export class PaymentFailed extends Error {
  constructor(
    readonly provenHex: string,
    override readonly cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "PaymentFailed";
  }
}

export function failureOf(err: unknown): ActionFailure {
  if (err instanceof PaymentFailed) return failureOf(err.cause);
  if (err instanceof RefusedError) return { kind: "refused", reason: err.reason };
  if (err instanceof WalletError) return { kind: "wallet", error: err };
  if (err instanceof IndexerError) return { kind: "indexer", detail: err.message };
  if (err instanceof ServiceError) {
    return err.status === 429 ? { kind: "limit" } : { kind: "service", detail: err.message };
  }
  const e = err as { type?: unknown } | null;
  if (e?.type === "DAppConnectorAPIError") return { kind: "wallet", error: toWalletError(err) };
  return { kind: "failed", detail: err instanceof Error ? err.message : String(err) };
}

/** A failure as plain data, for the history. */
export function storedFailure(f: ActionFailure): { kind: string; detail: string } {
  if (f.kind === "refused") return { kind: f.kind, detail: f.reason };
  if (f.kind === "wallet") return { kind: f.kind, detail: `${f.error.problem}: ${f.error.detail}` };
  if (f.kind === "limit") return { kind: f.kind, detail: "" };
  return { kind: f.kind, detail: f.detail };
}

/** Pays a proven transaction with whoever `payer` names. Returns the transaction's ID. */
async function pay(payer: Payer, provenHex: string, ctx: ActionContext): Promise<string> {
  if (payer === "hrdf") return payWithHrdf(ctx.settings.hrdfService as string, provenHex);
  return payWithWallet(ctx.connection as Connection, provenHex);
}

function checkPayer(payer: Payer, ctx: ActionContext) {
  if (payer === "own" && !ctx.connection) throw new WalletError("none");
  if (payer === "hrdf" && !ctx.settings.hrdfService) {
    throw new ServiceError(0, "no HRDF service in this build");
  }
}

/** Runs an action, paid by whoever `ctx.payer` names. `onStage` hears each stage as it starts. */
export async function runAction(
  request: ActionRequest,
  ctx: ActionContext,
  onStage: (stage: Stage) => void,
): Promise<ActionResult> {
  const payer = ctx.payer ?? "own";
  checkPayer(payer, ctx);
  const ms: Record<Stage, number> = { building: 0, proving: 0, paying: 0, confirming: 0 };
  let t = performance.now();
  const lap = (stage: Stage) => {
    const now = performance.now();
    ms[stage] = now - t;
    t = now;
  };

  onStage("building");
  const unproven = await buildCall({
    networkId: ctx.settings.networkId,
    indexer: ctx.readUrl,
    contract: ctx.settings.contractAddress,
    circuit: request.circuit,
    args: request.args,
    privateState: request.privateState,
  });
  lap("building");

  onStage("proving");
  const prover = await openProver(ctx.prover, {
    connection: ctx.connection,
    service: ctx.settings.hrdfService,
  });
  let proven: string;
  try {
    proven = await proveCall(unproven, prover);
  } finally {
    prover.stop();
  }
  lap("proving");
  const report = {
    prover: ctx.prover,
    payer,
    provenHex: proven,
    bytes: proven.length / 2,
  };

  if (payer === "researcher") {
    const proofFile = makeProofFile(ctx.settings.networkId, ctx.settings.contractAddress, proven);
    const disclosure = disclosureOf(
      request.circuit,
      request.args,
      request.privateState,
      null,
      request.requestSecret,
    );
    return { txId: null, ledger: null, proofFile, ms, disclosure, ...report };
  }

  onStage("paying");
  let txId: string;
  try {
    txId = await pay(payer, proven, ctx);
  } catch (err) {
    throw new PaymentFailed(proven, err);
  }
  lap("paying");

  onStage("confirming");
  const ledger = await waitForLedger(ctx.readUrl, ctx.settings.contractAddress, (l) =>
    hasLanded(request.landing, l),
  );
  lap("confirming");
  const disclosure = disclosureOf(
    request.circuit,
    request.args,
    request.privateState,
    ledger,
    request.requestSecret,
  );
  return { txId, ledger, proofFile: null, ms, disclosure, ...report };
}

/** Pays a kept proof again (a failed payment in the history), and waits until it lands. */
export async function retryPayment(
  retry: NonNullable<HistoryEntry["retry"]>,
  payer: Payer,
  ctx: ActionContext,
  onStage: (stage: Stage) => void = () => {},
): Promise<{ txId: string; ledger: Ledger; ms: Partial<Record<Stage, number>> }> {
  checkPayer(payer, ctx);
  const t0 = performance.now();
  onStage("paying");
  const txId = await pay(payer, retry.provenHex, ctx);
  const t1 = performance.now();
  onStage("confirming");
  const ledger = await waitForLedger(ctx.readUrl, ctx.settings.contractAddress, (l) =>
    hasLanded(retry.landing, l),
  );
  return { txId, ledger, ms: { paying: t1 - t0, confirming: performance.now() - t1 } };
}

/** When each stage of the action in progress started, for the stepper's elapsed time. */
export type StageTimes = Partial<Record<Stage, number>>;

/**
 * An action's state for a page: the stage while it runs and when each started, then its result or
 * failure. With `party`, each action goes into that party's history.
 */
export function useAction(party?: Party) {
  const [stage, setStage] = useState<Stage | null>(null);
  const [startedAt, setStartedAt] = useState<StageTimes>({});
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [failedAt, setFailedAt] = useState<Stage | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);

  const onStage = (s: Stage) => {
    setStage(s);
    setStartedAt((times) => ({ ...times, [s]: Date.now() }));
  };

  const run = async (request: ActionRequest, ctx: ActionContext): Promise<ActionResult | null> => {
    setFailure(null);
    setFailedAt(null);
    setResult(null);
    setStartedAt({});
    const id = newHistoryId();
    const at = new Date().toISOString();
    let current: Stage = "building";
    const track = (s: Stage) => {
      current = s;
      onStage(s);
    };
    const base = {
      id,
      circuit: request.circuit,
      subject: request.subject ?? "",
      at,
      prover: ctx.prover,
      payer: ctx.payer ?? "own",
    } as const;
    try {
      const r = await runAction(request, ctx, track);
      setResult(r);
      if (party) {
        await addHistory(party, {
          ...base,
          status: r.proofFile ? "file" : "landed",
          txId: r.txId,
          ms: r.ms,
          bytes: r.bytes,
        });
      }
      return r;
    } catch (err) {
      const f = failureOf(err);
      setFailure(f);
      setFailedAt(current);
      if (party) {
        await addHistory(party, {
          ...base,
          status: f.kind === "refused" ? "refused" : "failed",
          txId: null,
          ms: {},
          bytes: err instanceof PaymentFailed ? err.provenHex.length / 2 : null,
          failure: storedFailure(f),
          ...(err instanceof PaymentFailed
            ? { retry: { provenHex: err.provenHex, landing: request.landing } }
            : {}),
        });
      }
      return null;
    } finally {
      setStage(null);
    }
  };

  /** Pays a failed entry's kept proof again, and records the outcome on the same entry. */
  const retry = async (entry: HistoryEntry, ctx: ActionContext): Promise<boolean> => {
    if (!entry.retry || !party) return false;
    setFailure(null);
    setFailedAt(null);
    setStartedAt({});
    try {
      const r = await retryPayment(entry.retry, entry.payer ?? "own", ctx, onStage);
      await updateHistory(party, entry.id, ({ retry: _paid, failure: _gone, ...rest }) => ({
        ...rest,
        status: "landed",
        txId: r.txId,
        ms: r.ms,
      }));
      return true;
    } catch (err) {
      const f = failureOf(err);
      setFailure(f);
      setFailedAt("paying");
      await updateHistory(party, entry.id, (e) => ({ ...e, failure: storedFailure(f) }));
      return false;
    } finally {
      setStage(null);
    }
  };

  const reset = () => {
    setFailure(null);
    setFailedAt(null);
    setResult(null);
    setStartedAt({});
  };
  return {
    stage,
    startedAt,
    failure,
    failedAt,
    result,
    run,
    retry,
    reset,
    busy: stage !== null,
  };
}
