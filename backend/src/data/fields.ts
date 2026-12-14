/**
 * The visit's measured fields, as the clinic enters them: unit, decimals, hard limits and the
 * plausible range. One definition, used by the backend to validate a visit and served to the web
 * page (GET /api/visit-fields), which draws its form from it.
 *
 * Hard limits come from the contract's field types (VisitRecord in contract/src/telesphoros.compact,
 * converted by toRecord in record.ts): a value outside them can't be recorded. The plausible
 * ranges only trigger a warning ("please check this value"); they are starting values TO BE
 * CONFIRMED BY THE CLINICAL LEADS (doc/PARTY_INTERFACES.md).
 */

export type FieldGroup = "triage" | "labs";

export type FieldSpec = {
  /** The field's name in the visit (Visit.triage or Visit.labs). */
  key: string;
  group: FieldGroup;
  unit: string;
  /** Decimals the field keeps; more is refused rather than rounded. */
  decimals: number;
  min: number;
  max: number;
  warnMin: number;
  warnMax: number;
};

export const FIELDS: readonly FieldSpec[] = [
  {
    key: "heartRate",
    group: "triage",
    unit: "bpm",
    decimals: 0,
    min: 0,
    max: 65535,
    warnMin: 20,
    warnMax: 250,
  },
  {
    key: "oxygen",
    group: "triage",
    unit: "%",
    decimals: 0,
    min: 0,
    max: 100,
    warnMin: 50,
    warnMax: 100,
  },
  {
    key: "respiratoryRate",
    group: "triage",
    unit: "/min",
    decimals: 0,
    min: 0,
    max: 255,
    warnMin: 4,
    warnMax: 60,
  },
  {
    key: "systolic",
    group: "triage",
    unit: "mmHg",
    decimals: 0,
    min: 0,
    max: 65535,
    warnMin: 50,
    warnMax: 260,
  },
  {
    key: "diastolic",
    group: "triage",
    unit: "mmHg",
    decimals: 0,
    min: 0,
    max: 65535,
    warnMin: 30,
    warnMax: 160,
  },
  {
    key: "temperatureC",
    group: "triage",
    unit: "°C",
    decimals: 1,
    min: 0,
    max: 6553.5,
    warnMin: 30,
    warnMax: 43,
  },
  {
    key: "bmi",
    group: "triage",
    unit: "kg/m²",
    decimals: 1,
    min: 0,
    max: 6553.5,
    warnMin: 10,
    warnMax: 70,
  },
  {
    key: "hematocrit",
    group: "labs",
    unit: "%",
    decimals: 1,
    min: 0,
    max: 6553.5,
    warnMin: 10,
    warnMax: 70,
  },
  {
    key: "glucose",
    group: "labs",
    unit: "mg/dL",
    decimals: 0,
    min: 0,
    max: 65535,
    warnMin: 20,
    warnMax: 600,
  },
  {
    key: "hdl",
    group: "labs",
    unit: "mg/dL",
    decimals: 0,
    min: 0,
    max: 65535,
    warnMin: 10,
    warnMax: 150,
  },
  {
    key: "ldl",
    group: "labs",
    unit: "mg/dL",
    decimals: 0,
    min: 0,
    max: 65535,
    warnMin: 10,
    warnMax: 400,
  },
  {
    key: "hemoglobin",
    group: "labs",
    unit: "g/dL",
    decimals: 1,
    min: 0,
    max: 6553.5,
    warnMin: 3,
    warnMax: 25,
  },
  {
    key: "creatinine",
    group: "labs",
    unit: "mg/dL",
    decimals: 2,
    min: 0,
    max: 655.35,
    warnMin: 0.1,
    warnMax: 20,
  },
];

/** Limits of the visit's other entries. */
export const LIMITS = {
  localIdMax: 40,
  ageMax: 130,
  notesMax: 500,
  sexes: ["F", "M"] as const,
  languages: ["ht", "fr"] as const,
};
