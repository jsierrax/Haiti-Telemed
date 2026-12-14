import type { FieldSpec, VisitFields, VisitInput } from "../lib/api";

/** The visit fields, as the backend serves them (backend/src/data/fields.ts). */
const f = (
  key: string,
  group: "triage" | "labs",
  unit: string,
  decimals: number,
  max: number,
  warnMin: number,
  warnMax: number,
): FieldSpec => ({ key, group, unit, decimals, min: 0, max, warnMin, warnMax });

export const VISIT_FIELDS: VisitFields = {
  fields: [
    f("heartRate", "triage", "bpm", 0, 65535, 20, 250),
    f("oxygen", "triage", "%", 0, 100, 50, 100),
    f("respiratoryRate", "triage", "/min", 0, 255, 4, 60),
    f("systolic", "triage", "mmHg", 0, 65535, 50, 260),
    f("diastolic", "triage", "mmHg", 0, 65535, 30, 160),
    f("temperatureC", "triage", "°C", 1, 6553.5, 30, 43),
    f("bmi", "triage", "kg/m²", 1, 6553.5, 10, 70),
    f("hematocrit", "labs", "%", 1, 6553.5, 10, 70),
    f("glucose", "labs", "mg/dL", 0, 65535, 20, 600),
    f("hdl", "labs", "mg/dL", 0, 65535, 10, 150),
    f("ldl", "labs", "mg/dL", 0, 65535, 10, 400),
    f("hemoglobin", "labs", "g/dL", 1, 6553.5, 3, 25),
    f("creatinine", "labs", "mg/dL", 2, 655.35, 0.1, 20),
  ],
  limits: {
    localIdMax: 40,
    ageMax: 130,
    notesMax: 500,
    sexes: ["F", "M"],
    languages: ["ht", "fr"],
  },
};

export const EXAMPLE_VISIT: VisitInput = {
  patient: { localId: "SYN-0042", age: "57", sex: "F", language: "ht" },
  visitDate: "2026-10-20",
  values: {
    heartRate: "72",
    oxygen: "98",
    respiratoryRate: "16",
    systolic: "128",
    diastolic: "82",
    temperatureC: "36.6",
    bmi: "27.4",
    hematocrit: "41.2",
    glucose: "640",
    hdl: "52",
    ldl: "118",
    hemoglobin: "13.6",
    creatinine: "1.25",
  },
  notes: { ecg: "Normal sinus rhythm (synthetic)", otoscope: "" },
};

export const PSEUDONYM = "ab".repeat(32);
