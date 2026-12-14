/**
 * Turns a visit into the values the contract commits to. Every value becomes a whole number in a
 * fixed unit; everything else in the visit (patient, clinic, date, language, flow, attachments)
 * is covered by one `details` hash, so the commitment binds the whole record.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import type { VisitRecord } from "@telesphoros/contract";
import type { Visit } from "./synthetic.js";

/** JSON with keys sorted at every level, so the same visit always gives the same bytes. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

const whole = (value: number, factor: number, name: string): bigint => {
  const scaled = Math.round(value * factor);
  if (!Number.isFinite(scaled) || scaled < 0 || scaled > 0xffff) {
    throw new Error(`${name} is out of range: ${value}`);
  }
  return BigInt(scaled);
};

/** The hash of everything in the visit that isn't a separate field of the commitment. */
export function detailsHash(visit: Visit): Uint8Array {
  const { triage: _triage, labs: _labs, ...rest } = visit;
  return sha256(utf8ToBytes(canonicalJson(rest)));
}

export function toRecord(visit: Visit): VisitRecord {
  const { triage: t, labs: l } = visit;
  if (t.oxygen > 100 || t.respiratoryRate > 255) throw new Error("triage value out of range");
  return {
    heartRate: whole(t.heartRate, 1, "heart rate"),
    oxygen: BigInt(t.oxygen),
    respiratoryRate: BigInt(t.respiratoryRate),
    systolic: whole(t.systolic, 1, "systolic"),
    diastolic: whole(t.diastolic, 1, "diastolic"),
    temperature: whole(t.temperatureC, 10, "temperature"),
    bmi: whole(t.bmi, 10, "BMI"),
    hematocrit: whole(l.hematocrit, 10, "hematocrit"),
    glucose: whole(l.glucose, 1, "glucose"),
    hdl: whole(l.hdl, 1, "HDL"),
    ldl: whole(l.ldl, 1, "LDL"),
    hemoglobin: whole(l.hemoglobin, 10, "hemoglobin"),
    creatinine: whole(l.creatinine, 100, "creatinine"),
    details: detailsHash(visit),
  };
}
