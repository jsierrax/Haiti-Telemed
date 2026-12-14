/**
 * What HRDF's fee service agrees to pay for (doc/PREPROD_UI_FLOW.md, "HRDF's fee service"):
 * exactly one call to a patient's circuit or an approved researcher's `openRequest` circuit on
 * this contract, and nothing else in the transaction. Otherwise it would sponsor anything anyone
 * sends it: coins, other contracts, the administrator's or the clinics' own actions. `openRequest`
 * proves Merkle membership in `ledger.researchers`, so only HRDF-approved researchers can produce
 * a valid call.
 *
 * The researcher's page runs the same check on a patient's proof file before paying for it, so
 * this module also runs in the browser: no Node APIs.
 */
import {
  type Bindingish,
  ContractCall,
  type PreBinding,
  type Proof,
  type Proofish,
  type SignatureEnabled,
  type Signaturish,
  Transaction,
} from "@midnight-ntwrk/midnight-js-protocol/v9";

/** The patient's circuits: consenting, withdrawing, and answering a request. */
export const PATIENT_CIRCUITS = ["grantConsent", "revokeConsent", "proveEligibility"] as const;

/** All circuits HRDF's fee service agrees to sponsor: patient actions and approved researcher requests. */
export const SPONSORED_CIRCUITS = [...PATIENT_CIRCUITS, "openRequest"] as const;

export type UnboundTx = Transaction<SignatureEnabled, Proof, PreBinding>;

/** The proven, unpaid transaction a page sends, or null when the hex isn't one. */
export function parseProven(hex: string): UnboundTx | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  try {
    return Transaction.deserialize<SignatureEnabled, Proof, PreBinding>(
      "signature",
      "proof",
      "pre-binding",
      Uint8Array.from(hex.match(/../g) ?? [], (b) => Number.parseInt(b, 16)),
    );
  } catch {
    return null;
  }
}

/** Why the service must not pay for `tx`, or null when it may. */
export function refuseToPay(
  tx: Transaction<Signaturish, Proofish, Bindingish>,
  contract: string,
  circuits: readonly string[] = SPONSORED_CIRCUITS,
): string | null {
  if (tx.rewards !== undefined) return "a rewards claim";
  if (tx.guaranteedOffer !== undefined) return "shielded coins";
  if (tx.fallibleOffer !== undefined && tx.fallibleOffer.size > 0) return "shielded coins";
  const intents = [...(tx.intents?.values() ?? [])];
  if (intents.length !== 1) return "not exactly one intent";
  const intent = intents[0];
  if (!intent) return "not exactly one intent";
  if (
    intent.guaranteedUnshieldedOffer !== undefined ||
    intent.fallibleUnshieldedOffer !== undefined
  ) {
    return "unshielded coins";
  }
  if (intent.dustActions !== undefined) return "DUST actions";
  if (intent.actions.length !== 1) return "not exactly one action";
  const call = intent.actions[0];
  if (!(call instanceof ContractCall)) return "not a contract call";
  if (call.address !== contract) return "another contract";
  const entry =
    typeof call.entryPoint === "string"
      ? call.entryPoint
      : new TextDecoder().decode(call.entryPoint);
  if (!circuits.includes(entry)) return `the circuit ${entry}`;
  return null;
}
