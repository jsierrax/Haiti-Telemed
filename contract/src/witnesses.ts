import type { MerkleTreePath, WitnessContext } from "@midnight-ntwrk/compact-runtime";
import type { Ledger, VisitOpening } from "./managed/telesphoros/contract/index.js";

/**
 * What one party keeps on their own device: the administrator, a clinic, a researcher or a patient. It never
 * goes on-chain; the witnesses below hand parts of it to the proof.
 */
export type PrivateState = {
  /** The party's secret. Its hashes identify the party; the secret itself is never disclosed. */
  readonly secretKey: Uint8Array;
  /** A patient's private copy of the visit they prove facts about, from the clinic. */
  readonly visit: VisitOpening | null;
};

type Ctx = WitnessContext<Ledger, PrivateState>;

export const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

export const witnesses = {
  secretKey: ({ privateState }: Ctx): [PrivateState, Uint8Array] => [
    privateState,
    privateState.secretKey,
  ],

  clinicPath: (
    { ledger, privateState }: Ctx,
    clinic: Uint8Array,
  ): [PrivateState, MerkleTreePath<Uint8Array>] => {
    const path = ledger.clinics.findPathForLeaf(clinic);
    if (!path) throw new Error("not a registered clinic");
    return [privateState, path];
  },

  researcherPath: (
    { ledger, privateState }: Ctx,
    researcher: Uint8Array,
  ): [PrivateState, MerkleTreePath<Uint8Array>] => {
    const path = ledger.researchers.findPathForLeaf(researcher);
    if (!path) throw new Error("not an approved researcher");
    return [privateState, path];
  },

  visitOpening: ({ privateState }: Ctx): [PrivateState, VisitOpening] => {
    if (!privateState.visit) throw new Error("no visit on this device");
    return [privateState, privateState.visit];
  },

  visitPath: (
    { ledger, privateState }: Ctx,
    leaf: Uint8Array,
  ): [PrivateState, MerkleTreePath<Uint8Array>] => {
    const path = ledger.visits.findPathForLeaf(leaf);
    if (!path) throw new Error("the record does not match a recorded visit");
    return [privateState, path];
  },
};

/** A fresh private state with a new random secret and no visit. */
export function newPrivateState(random: (n: number) => Uint8Array): PrivateState {
  return { secretKey: random(32), visit: null };
}
