/**
 * A visit bundle: what the clinic stores off-chain for each visit. It holds the full visit and
 * everything needed to recompute the visit's on-chain commitment. It is only ever stored
 * encrypted (see store.ts).
 */
import { bytesToHex, hexToBytes } from "@noble/ciphers/utils.js";
import { pureCircuits, type VisitOpening } from "@telesphoros/contract";
import { toRecord } from "../data/record.js";
import type { Visit } from "../data/synthetic.js";

export type VisitBundle = {
  visit: Visit;
  /** The clinic that recorded the visit, as its clinic ID (hex). */
  clinicId: string;
  /** The patient's visit pseudonym (hex), which the patient gave the clinic. */
  patientRef: string;
  /** 32 fresh random bytes (hex), used once, for this visit's commitment only. */
  salt: string;
};

export function newBundle(
  visit: Visit,
  clinicId: Uint8Array,
  patientRef: Uint8Array,
  random: (n: number) => Uint8Array,
): VisitBundle {
  return {
    visit,
    clinicId: bytesToHex(clinicId),
    patientRef: bytesToHex(patientRef),
    salt: bytesToHex(random(32)),
  };
}

/** What the patient keeps to prove facts about the visit (the contract's VisitOpening). */
export function openingOf(bundle: VisitBundle): VisitOpening {
  return {
    clinic: hexToBytes(bundle.clinicId),
    record: toRecord(bundle.visit),
    salt: hexToBytes(bundle.salt),
  };
}

/** The visit's on-chain commitment, recomputed from the bundle. */
export function commitmentOf(bundle: VisitBundle): Uint8Array {
  const opening = openingOf(bundle);
  return pureCircuits.visitLeaf(
    opening.clinic,
    hexToBytes(bundle.patientRef),
    opening.record,
    opening.salt,
  );
}
