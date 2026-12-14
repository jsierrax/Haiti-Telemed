/*
  What an action made public and what it used without disclosing it, for the inspector
  (doc/PREPROD_WEB_APP_DESIGN.md, "The core pattern"). It follows the contract
  (contract/src/telesphoros.compact): each circuit's disclose() calls are the public side; its
  arguments and witnesses that aren't disclosed are the private side.

  Values are shown as they are (IDs in hex), or as a key of the page's text when they are words.
*/
import type { VisitRecord } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import {
  type Ledger,
  pureCircuits,
} from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import type { PrivateState } from "@telesphoros/contract/witnesses";
import type { CircuitName } from "./chain/call";
import type { ProdKey } from "./i18n";
import { studyNameOf } from "./studies";
import { toHex } from "./vault";

export type DisclosureItem = {
  readonly label: ProdKey;
  /** The value itself, or the key of a text when `words` is set. */
  readonly value: string;
  readonly words?: boolean;
};

export type Disclosure = {
  readonly public: readonly DisclosureItem[];
  readonly private: readonly DisclosureItem[];
};

const never = (label: ProdKey): DisclosureItem => ({
  label,
  value: "disclosure.neverSent",
  words: true,
});

/** The public and private sides of `circuit` called with `args`, and the ledger once it landed. */
export function disclosureOf(
  circuit: CircuitName,
  args: readonly unknown[],
  privateState: PrivateState,
  ledger: Ledger | null,
  /** For openRequest: the request's secret, which only this browser and the patient know. */
  requestSecret?: Uint8Array,
): Disclosure {
  const sk = privateState.secretKey;
  switch (circuit) {
    case "registerClinic": {
      const [clinic] = args as [Uint8Array];
      return {
        public: [{ label: "disclosure.clinicHash", value: toHex(clinic) }],
        private: [never("disclosure.adminSecret")],
      };
    }
    case "approveResearcher": {
      const [researcher] = args as [Uint8Array];
      return {
        public: [{ label: "disclosure.researcherHash", value: toHex(researcher) }],
        private: [never("disclosure.adminSecret")],
      };
    }
    case "openRequest": {
      const [key] = args as [Uint8Array];
      return {
        public: [
          { label: "disclosure.requestKey", value: toHex(key) },
          { label: "disclosure.byResearcher", value: "disclosure.someResearcher", words: true },
        ],
        private: [
          ...(requestSecret
            ? [{ label: "disclosure.requestSecret" as ProdKey, value: toHex(requestSecret) }]
            : []),
          never("disclosure.researcherSecret"),
        ],
      };
    }
    case "createStudy": {
      const [study, threshold] = args as [Uint8Array, bigint];
      return {
        public: [
          { label: "disclosure.study", value: studyNameOf(study) },
          { label: "disclosure.threshold", value: `≥ ${threshold} mg/dL` },
        ],
        private: [never("disclosure.adminSecret")],
      };
    }
    case "recordVisit": {
      const [patient, record, salt] = args as [Uint8Array, VisitRecord, Uint8Array];
      const leaf = pureCircuits.visitLeaf(pureCircuits.clinicId(sk), patient, record, salt);
      return {
        public: [
          { label: "disclosure.commitment", value: toHex(leaf) },
          { label: "disclosure.byClinic", value: "disclosure.someClinic", words: true },
        ],
        private: [
          { label: "disclosure.patientPseudonym", value: toHex(patient) },
          { label: "disclosure.glucose", value: `${record.glucose} mg/dL` },
          { label: "disclosure.record", value: "disclosure.recordValues", words: true },
          { label: "disclosure.salt", value: toHex(salt) },
          never("disclosure.clinicSecret"),
        ],
      };
    }
    case "grantConsent":
    case "revokeConsent": {
      const [study] = args as [Uint8Array];
      return {
        public: [
          { label: "disclosure.study", value: studyNameOf(study) },
          {
            label:
              circuit === "grantConsent"
                ? "disclosure.pseudonymAdded"
                : "disclosure.pseudonymRemoved",
            value: toHex(pureCircuits.consentTag(sk, study)),
          },
        ],
        private: [never("disclosure.patientSecret")],
      };
    }
    case "proveEligibility": {
      const [requestSecret, study] = args as [Uint8Array, Uint8Array];
      const key = pureCircuits.requestKey(requestSecret, study);
      const found = ledger?.answers.member(key) ? ledger.answers.lookup(key) : null;
      // An answer under this key proved for another study isn't this patient's answer.
      const answer = found && toHex(found.study) === toHex(study) ? found : null;
      const visit = privateState.visit;
      return {
        public: [
          { label: "disclosure.requestKey", value: toHex(key) },
          { label: "disclosure.study", value: studyNameOf(study) },
          { label: "disclosure.pseudonym", value: toHex(pureCircuits.consentTag(sk, study)) },
          answer
            ? {
                label: "disclosure.answer",
                value: answer.eligible ? "disclosure.yes" : "disclosure.no",
                words: true,
              }
            : { label: "disclosure.answer", value: "disclosure.onceOnLedger", words: true },
        ],
        private: [
          { label: "disclosure.requestSecret", value: toHex(requestSecret) },
          ...(visit
            ? [
                { label: "disclosure.glucose" as ProdKey, value: `${visit.record.glucose} mg/dL` },
                { label: "disclosure.clinic" as ProdKey, value: toHex(visit.clinic) },
                { label: "disclosure.salt" as ProdKey, value: toHex(visit.salt) },
              ]
            : []),
          never("disclosure.patientSecret"),
        ],
      };
    }
  }
}
