/**
 * A visit as the clinic enters it, checked and turned into a Visit. Values may arrive as typed in
 * the form: strings, with a point or a comma as the decimal separator. Every value is required for
 * the visit's commitment; a value with more decimals than its field keeps is refused rather than
 * silently rounded.
 */
import { FIELDS, type FieldSpec, LIMITS } from "./fields.js";
import { SYNTHETIC_NOTICE, type Visit } from "./synthetic.js";

export type EntryProblem =
  | "required"
  | "notANumber"
  | "tooManyDecimals"
  | "outOfRange"
  | "tooLong"
  | "invalid"
  | "future"
  | "duplicate";

/** A field the clinic must correct, and why. Translated by the web page. */
export class EntryError extends Error {
  constructor(
    readonly field: string,
    readonly problem: EntryProblem,
  ) {
    super(`${field}: ${problem}`);
  }
}

export type VisitInput = {
  patient?: { localId?: unknown; age?: unknown; sex?: unknown; language?: unknown };
  visitDate?: unknown;
  values?: Record<string, unknown>;
  notes?: { ecg?: unknown; otoscope?: unknown };
};

/** A number from a form: "36,1" and "36.1" are the same. Checks decimals and the hard limits. */
export function parseValue(
  raw: unknown,
  spec: Pick<FieldSpec, "key" | "decimals" | "min" | "max">,
) {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (text === "") throw new EntryError(spec.key, "required");
  const normalized = text.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(normalized)) throw new EntryError(spec.key, "notANumber");
  const decimals = normalized.split(".")[1]?.length ?? 0;
  if (decimals > spec.decimals) throw new EntryError(spec.key, "tooManyDecimals");
  const value = Number(normalized);
  if (value < spec.min || value > spec.max) throw new EntryError(spec.key, "outOfRange");
  return value;
}

const text = (raw: unknown, field: string, max: number, required: boolean) => {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (required && value === "") throw new EntryError(field, "required");
  if (value.length > max) throw new EntryError(field, "tooLong");
  return value;
};

function oneOf<T extends string>(raw: unknown, field: string, allowed: readonly T[]): T {
  if (raw === undefined || raw === "") throw new EntryError(field, "required");
  if (!allowed.includes(raw as T)) throw new EntryError(field, "invalid");
  return raw as T;
}

/** A visit date: YYYY-MM-DD, a real date, not in the future. */
function visitDate(raw: unknown, today: Date): string {
  if (raw === undefined || raw === "") throw new EntryError("visitDate", "required");
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new EntryError("visitDate", "invalid");
  }
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw new EntryError("visitDate", "invalid");
  }
  if (raw > today.toISOString().slice(0, 10)) throw new EntryError("visitDate", "future");
  return raw;
}

/** The checked visit, recorded by `clinic` (its English name, as the synthetic visits use). */
export function visitFromInput(
  input: VisitInput,
  clinic: Visit["clinic"],
  today = new Date(),
): Visit {
  const p = input.patient ?? {};
  const localId = text(p.localId, "localId", LIMITS.localIdMax, true);
  const age = parseValue(p.age, { key: "age", decimals: 0, min: 0, max: LIMITS.ageMax });
  const sex = oneOf(p.sex, "sex", LIMITS.sexes);
  const language = oneOf(p.language, "language", LIMITS.languages);
  const date = visitDate(input.visitDate, today);

  const values = input.values ?? {};
  const parsed = Object.fromEntries(FIELDS.map((f) => [f.key, parseValue(values[f.key], f)]));
  const v = (key: string) => {
    const value = parsed[key];
    if (value === undefined) throw new EntryError(key, "required");
    return value;
  };

  return {
    synthetic: true,
    notice: SYNTHETIC_NOTICE,
    patient: { syntheticId: localId, age, sex, language },
    clinic,
    visitDate: date,
    flow: ["nurse", "triage", "doctor"],
    triage: {
      heartRate: v("heartRate"),
      oxygen: v("oxygen"),
      respiratoryRate: v("respiratoryRate"),
      systolic: v("systolic"),
      diastolic: v("diastolic"),
      temperatureC: v("temperatureC"),
      bmi: v("bmi"),
    },
    labs: {
      hematocrit: v("hematocrit"),
      glucose: v("glucose"),
      hdl: v("hdl"),
      ldl: v("ldl"),
      hemoglobin: v("hemoglobin"),
      creatinine: v("creatinine"),
    },
    attachments: {
      ecg: text(input.notes?.ecg, "ecg", LIMITS.notesMax, false),
      otoscope: text(input.notes?.otoscope, "otoscope", LIMITS.notesMax, false),
    },
  };
}

/** A visit as the form shows it: every value as text. For "fill with an example". */
export function inputFromVisit(visit: Visit): VisitInput {
  const values: Record<string, string> = {};
  for (const f of FIELDS) {
    const source = f.group === "triage" ? visit.triage : visit.labs;
    values[f.key] = String((source as Record<string, number>)[f.key]);
  }
  return {
    patient: {
      localId: visit.patient.syntheticId,
      age: String(visit.patient.age),
      sex: visit.patient.sex,
      language: visit.patient.language,
    },
    visitDate: visit.visitDate,
    values,
    notes: { ...visit.attachments },
  };
}
