/**
 * The clinic's visit form, without the page: reading a typed value, checking it against the
 * backend's field definitions, and warnings for unusual values. The backend validates again; this
 * only lets the clinic correct a value before waiting for it.
 */
import type { FieldSpec, VisitInput } from "./api";

export type Problem =
  | "required"
  | "notANumber"
  | "tooManyDecimals"
  | "outOfRange"
  | "tooLong"
  | "invalid"
  | "future";

/**
 * Strips non-numeric characters while typing or pasting into a clinical numeric input.
 * - `decimals === 0`: keeps ASCII digits `0–9` only (Age, heart rate, SpO2, BP, glucose, PINs).
 * - `decimals > 0`: keeps digits plus at most one `.` or `,` (French decimal comma) and at most
 *   `decimals` fractional digits.
 */
export function sanitizeNumericInput(raw: string, decimals: number): string {
  if (decimals <= 0) return raw.replace(/\D+/g, "");
  let out = "";
  let sep = "";
  let frac = 0;
  for (const ch of raw) {
    if (ch >= "0" && ch <= "9") {
      if (sep) {
        if (frac >= decimals) continue;
        frac += 1;
      }
      out += ch;
    } else if ((ch === "." || ch === ",") && !sep) {
      sep = ch;
      out += ch;
    }
  }
  return out;
}

/** A typed number: "36,1" and "36.1" are the same. Null with the problem when it isn't valid. */
export function readValue(
  raw: string,
  spec: Pick<FieldSpec, "decimals" | "min" | "max">,
): { value: number; problem: null } | { value: null; problem: Problem } {
  const text = raw.trim().replace(",", ".");
  if (text === "") return { value: null, problem: "required" };
  if (!/^\d+(\.\d+)?$/.test(text)) return { value: null, problem: "notANumber" };
  if ((text.split(".")[1]?.length ?? 0) > spec.decimals) {
    return { value: null, problem: "tooManyDecimals" };
  }
  const value = Number(text);
  if (value < spec.min || value > spec.max) return { value: null, problem: "outOfRange" };
  return { value, problem: null };
}

export const today = () => new Date().toISOString().slice(0, 10);

export function emptyVisit(): VisitInput {
  return {
    patient: { localId: "", age: "", sex: "", language: "" },
    visitDate: today(),
    values: {},
    notes: { ecg: "", otoscope: "" },
  };
}

const CARD_RE = /^(?:tpc1\.[0-9a-fA-F]{64}\.[0-9a-fA-F]{64}|[0-9a-fA-F]{64})$/;

/** Every field the clinic must correct, as field → problem. Empty when the visit can be reviewed. */
export function checkVisit(
  input: VisitInput,
  patientRef: string,
  fields: FieldSpec[],
  limits: { localIdMax: number; ageMax: number; notesMax: number },
  now = today(),
): Record<string, Problem> {
  const problems: Record<string, Problem> = {};
  if (!CARD_RE.test(patientRef.trim())) {
    problems.patientRef = patientRef.trim() === "" ? "required" : "invalid";
  }
  const id = input.patient.localId.trim();
  if (id === "") problems.localId = "required";
  else if (id.length > limits.localIdMax) problems.localId = "tooLong";
  const age = readValue(input.patient.age, { decimals: 0, min: 0, max: limits.ageMax });
  if (age.problem) problems.age = age.problem;
  if (input.patient.sex === "") problems.sex = "required";
  if (input.patient.language === "") problems.language = "required";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.visitDate)) problems.visitDate = "invalid";
  else if (input.visitDate > now) problems.visitDate = "future";
  for (const f of fields) {
    const r = readValue(input.values[f.key] ?? "", f);
    if (r.problem) problems[f.key] = r.problem;
  }
  if (input.notes.ecg.length > limits.notesMax) problems.ecg = "tooLong";
  if (input.notes.otoscope.length > limits.notesMax) problems.otoscope = "tooLong";
  return problems;
}

export type Warning = { field: string; kind: "unusual" | "diastolic"; spec?: FieldSpec };

/** Values that are valid but unusual: the clinic should check them, and can still record. */
export function warningsOf(input: VisitInput, fields: FieldSpec[]): Warning[] {
  const warnings: Warning[] = [];
  for (const f of fields) {
    const r = readValue(input.values[f.key] ?? "", f);
    if (r.value !== null && (r.value < f.warnMin || r.value > f.warnMax)) {
      warnings.push({ field: f.key, kind: "unusual", spec: f });
    }
  }
  const sys = Number((input.values.systolic ?? "").replace(",", "."));
  const dia = Number((input.values.diastolic ?? "").replace(",", "."));
  if (input.values.systolic && input.values.diastolic && dia >= sys) {
    warnings.push({ field: "diastolic", kind: "diastolic" });
  }
  return warnings;
}
