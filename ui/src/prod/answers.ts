/*
  How the researcher reads the answer to one of their requests on the ledger. The answer is stored
  under the key of the request's secret, and records the study it was proved for: an answer for
  another study says nothing about the study the researcher asked about.
*/
import type { VisitBundle } from "@telesphoros/backend/storage/bundle";
import {
  type Ledger,
  pureCircuits,
} from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { fromHex, toHex } from "./vault";
import { commitmentHex } from "./visitCopy";

/** "unopened": the request isn't on the ledger yet, so a patient's answer would be refused. */
export type AnswerStatus = "unopened" | "waiting" | "yes" | "no" | "other study";

/** The status of the request for `study` whose secret is `requestSecret`, and who answered it. */
export function answerStatus(
  ledger: Pick<Ledger, "answers" | "requests"> | null,
  request: { readonly study: string; readonly requestSecret: string },
): { status: AnswerStatus; participant: string | null } {
  const key = pureCircuits.requestKey(fromHex(request.requestSecret), fromHex(request.study));
  if (ledger && !ledger.requests.member(key)) return { status: "unopened", participant: null };
  if (!ledger?.answers.member(key)) return { status: "waiting", participant: null };
  const a = ledger.answers.lookup(key);
  if (toHex(a.study) !== request.study) return { status: "other study", participant: null };
  return { status: a.eligible ? "yes" : "no", participant: toHex(a.participant) };
}

/**
 * The visit the patient's earlier answers for `study` used, if they answered before: the contract
 * refuses an answer for the study from any other visit.
 */
export function answeredVisit(
  ledger: Pick<Ledger, "answerVisits"> | null,
  secret: Uint8Array,
  study: Uint8Array,
  visits: readonly VisitBundle[],
): VisitBundle | undefined {
  const participant = pureCircuits.consentTag(secret, study);
  if (!ledger?.answerVisits.member(participant)) return undefined;
  const tag = toHex(ledger.answerVisits.lookup(participant));
  return visits.find(
    (v) => toHex(pureCircuits.visitTag(secret, fromHex(commitmentHex(v)))) === tag,
  );
}
