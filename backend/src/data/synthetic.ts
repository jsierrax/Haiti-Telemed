/**
 * Synthetic patient visits, from the fields of the October 9 clinical mind map. Every value is
 * made up: no real patient data is ever used in the demo. A fixed seed gives the same visits on
 * every run, so demos and tests can be reproduced.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

export const SYNTHETIC_NOTICE = "SYNTHETIC DATA: generated for the demo, not a real patient.";

/** The five sites of the HRDF pilot in Aquin. */
export const CLINICS = [
  "Aquin Community Hospital",
  "Satellite clinic 1",
  "Satellite clinic 2",
  "Satellite clinic 3",
  "Satellite clinic 4",
] as const;

export type Language = "ht" | "fr";

/** A full visit as the clinic keeps it, off-chain and encrypted. */
export type Visit = {
  synthetic: true;
  notice: typeof SYNTHETIC_NOTICE;
  patient: {
    /** A made-up ID; never a real name or national ID. */
    syntheticId: string;
    age: number;
    sex: "F" | "M";
    /** The language the patient is seen in (Haitian Creole or French). */
    language: Language;
  };
  clinic: (typeof CLINICS)[number];
  visitDate: string;
  /** The nurse → triage → doctor flow from the mind map. */
  flow: ["nurse", "triage", "doctor"];
  triage: {
    heartRate: number; // beats per minute
    oxygen: number; // SpO2, percent
    respiratoryRate: number; // breaths per minute
    systolic: number; // mmHg
    diastolic: number; // mmHg
    temperatureC: number; // degrees Celsius, one decimal
    bmi: number; // one decimal
  };
  labs: {
    hematocrit: number; // percent, one decimal
    glucose: number; // mg/dL
    hdl: number; // mg/dL
    ldl: number; // mg/dL
    hemoglobin: number; // g/dL, one decimal
    creatinine: number; // mg/dL, two decimals
  };
  /** Placeholders only: no real ECG trace or otoscope image. */
  attachments: { ecg: string; otoscope: string };
};

/** A deterministic random source: SHA-256 of the seed and a counter. */
export class SeededRandom {
  private counter = 0;

  constructor(private readonly seed: string) {}

  /** A number in [0, 1). */
  next(): number {
    const block = sha256(utf8ToBytes(`${this.seed}:${this.counter++}`));
    const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
    return view.getUint32(0) / 2 ** 32;
  }

  /** A whole number in [min, max]. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** A number in [min, max], rounded to `decimals` places. */
  decimal(min: number, max: number, decimals: number): number {
    const factor = 10 ** decimals;
    return Math.round((min + this.next() * (max - min)) * factor) / factor;
  }

  pick<T>(items: readonly T[]): T {
    const item = items[this.int(0, items.length - 1)];
    if (item === undefined) throw new Error("pick from an empty list");
    return item;
  }
}

const ECG = ["Normal sinus rhythm", "Sinus tachycardia", "Normal sinus rhythm, borderline QT"];
const OTOSCOPE = ["Tympanic membranes normal", "Mild cerumen, membranes visible"];

/** Glucose of the first two patients, so every set has one patient who qualifies and one who doesn't. */
export const QUALIFYING_GLUCOSE = 152;
export const NON_QUALIFYING_GLUCOSE = 94;

/**
 * Generates `count` synthetic visits from `seed`. Patient 1 has high glucose (qualifies for the
 * demo diabetes study), patient 2 has normal glucose; the others are random.
 */
export function generateVisits(count: number, seed = "telesphoros-demo"): Visit[] {
  const rnd = new SeededRandom(seed);
  return Array.from({ length: count }, (_, i): Visit => {
    const glucose =
      i === 0 ? QUALIFYING_GLUCOSE : i === 1 ? NON_QUALIFYING_GLUCOSE : rnd.int(72, 210);
    const day = rnd.int(1, 28);
    return {
      synthetic: true,
      notice: SYNTHETIC_NOTICE,
      patient: {
        syntheticId: `SYN-${String(i + 1).padStart(4, "0")}`,
        age: rnd.int(18, 85),
        sex: rnd.pick(["F", "M"] as const),
        language: rnd.pick(["ht", "fr"] as const),
      },
      clinic: i === 0 ? CLINICS[0] : rnd.pick(CLINICS),
      visitDate: `2026-10-${String(day).padStart(2, "0")}`,
      flow: ["nurse", "triage", "doctor"],
      triage: {
        heartRate: rnd.int(58, 104),
        oxygen: rnd.int(93, 100),
        respiratoryRate: rnd.int(12, 22),
        systolic: rnd.int(100, 165),
        diastolic: rnd.int(60, 100),
        temperatureC: rnd.decimal(36.1, 38.4, 1),
        bmi: rnd.decimal(17.5, 34, 1),
      },
      labs: {
        hematocrit: rnd.decimal(33, 50, 1),
        glucose,
        hdl: rnd.int(32, 78),
        ldl: rnd.int(70, 190),
        hemoglobin: rnd.decimal(10.5, 17, 1),
        creatinine: rnd.decimal(0.55, 1.4, 2),
      },
      attachments: {
        ecg: `${rnd.pick(ECG)} (synthetic placeholder)`,
        otoscope: `${rnd.pick(OTOSCOPE)} (synthetic placeholder)`,
      },
    };
  });
}
