/*
  What an action changes on the ledger, as plain data, so the page can tell when it has landed
  (chain/read.ts) — and so a failed payment kept in the history can be retried later and checked
  the same way.
*/
import type { Ledger } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { fromHex } from "./vault";

export type Landing =
  | { readonly kind: "clinic"; readonly id: string }
  | { readonly kind: "researcher"; readonly id: string }
  | { readonly kind: "request"; readonly key: string }
  | { readonly kind: "study"; readonly id: string }
  | { readonly kind: "visit"; readonly leaf: string }
  | { readonly kind: "consent"; readonly tag: string; readonly present: boolean }
  | { readonly kind: "answer"; readonly key: string };

/** Whether the ledger shows the action. */
export function hasLanded(landing: Landing, ledger: Ledger): boolean {
  switch (landing.kind) {
    case "clinic":
      return ledger.clinics.findPathForLeaf(fromHex(landing.id)) !== undefined;
    case "researcher":
      return ledger.researchers.findPathForLeaf(fromHex(landing.id)) !== undefined;
    case "request":
      return ledger.requests.member(fromHex(landing.key));
    case "study":
      return ledger.studies.member(fromHex(landing.id));
    case "visit":
      return ledger.visits.findPathForLeaf(fromHex(landing.leaf)) !== undefined;
    case "consent":
      return ledger.consents.member(fromHex(landing.tag)) === landing.present;
    case "answer":
      return ledger.answers.member(fromHex(landing.key));
  }
}
