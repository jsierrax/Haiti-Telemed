/*
  Typed QR payload routing for the unified scanner (doc/CLINIC_WORKFLOW.md, "Phase 0").
  Recognizes every Telesphoros QR format:
  - Clinic ID: `tsc1.<64-hex>` or a raw 64-hex ID (when hint is "clinic" or "auto")
  - Patient card: `tpc1.<ref64>.<encPub64>` or `tsp1.<ref64>` (or raw 64-hex when hint is "patientCard")
  - Researcher request: `tsr1.<study64>.<secret64>`
  - Visit copy: JSON `telesphoros-visit` (plain, X25519-sealed, or passphrase) or `tsv1.<json>`
*/
import { parseRequestCode } from "../lib/requestCode";
import { type InspectedCopy, inspectCopy, parsePatientCard } from "./visitCopy";

const HEX64 = /^[0-9a-f]{64}$/;
const CLINIC_PREFIX = "tsc1.";
const PATIENT_PREFIX = "tsp1.";
const VISIT_PREFIX = "tsv1.";

export type QrPayload =
  | { readonly kind: "clinic"; readonly clinicId: string }
  | {
      readonly kind: "patientCard";
      readonly raw: string;
      readonly patientRef: string;
      readonly encPub: string | null;
    }
  | { readonly kind: "visitCopy"; readonly raw: string; readonly inspected: InspectedCopy }
  | {
      readonly kind: "request";
      readonly code: string;
      readonly study: string;
      readonly requestSecret: string;
    }
  | { readonly kind: "unknown"; readonly raw: string };

/** Encodes a clinic ID with the typed prefix for QR codes. */
export const encodeClinicQr = (clinicIdHex: string): string =>
  `${CLINIC_PREFIX}${clinicIdHex.trim().toLowerCase()}`;

/**
 * Classifies scanned QR text so a single scanner can route automatically to the right screen.
 * `hint` disambiguates legacy untyped 64-hex strings (defaults to `"clinic"` on the patient side
 * and `"patientCard"` on the clinic side).
 */
export function parseQrPayload(
  rawText: string,
  hint: "clinic" | "patientCard" = "clinic",
): QrPayload {
  const text = rawText.trim();
  if (text === "") return { kind: "unknown", raw: rawText };
  const lower = text.toLowerCase();

  // 1. Typed clinic ID: `tsc1.<64-hex>`
  if (lower.startsWith(CLINIC_PREFIX)) {
    const hex = lower.slice(CLINIC_PREFIX.length);
    if (HEX64.test(hex)) return { kind: "clinic", clinicId: hex };
    return { kind: "unknown", raw: rawText };
  }

  // 2. Researcher request: `tsr1.<study64>.<secret64>`
  const req = parseRequestCode(text);
  if (req) {
    return {
      kind: "request",
      code: `tsr1.${req.study}.${req.requestSecret}`,
      study: req.study,
      requestSecret: req.requestSecret,
    };
  }

  // 3. Typed patient card (`tpc1.<ref>.<pub>` or `tsp1.<ref>`)
  if (lower.startsWith(PATIENT_PREFIX)) {
    const ref = lower.slice(PATIENT_PREFIX.length);
    if (HEX64.test(ref)) {
      return { kind: "patientCard", raw: ref, patientRef: ref, encPub: null };
    }
    return { kind: "unknown", raw: rawText };
  }
  if (lower.startsWith("tpc1.")) {
    const card = parsePatientCard(text);
    if (card) {
      return {
        kind: "patientCard",
        raw: `tpc1.${card.patientRef}.${card.encPub}`,
        patientRef: card.patientRef,
        encPub: card.encPub,
      };
    }
    return { kind: "unknown", raw: rawText };
  }

  // 4. Visit copy (typed `tsv1.<json>` or raw JSON envelope)
  const visitJson = text.startsWith(VISIT_PREFIX) ? text.slice(VISIT_PREFIX.length) : text;
  const inspected = inspectCopy(visitJson);
  if (inspected) {
    return { kind: "visitCopy", raw: visitJson, inspected };
  }

  // 5. Legacy raw 64-hex string (clinic ID or patient pseudonym depending on context)
  if (HEX64.test(lower)) {
    if (hint === "patientCard") {
      return { kind: "patientCard", raw: lower, patientRef: lower, encPub: null };
    }
    return { kind: "clinic", clinicId: lower };
  }

  return { kind: "unknown", raw: rawText };
}
