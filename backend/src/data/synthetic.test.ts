import { describe, expect, it } from "vitest";
import { canonicalJson, toRecord } from "./record.js";
import {
  generateVisits,
  NON_QUALIFYING_GLUCOSE,
  QUALIFYING_GLUCOSE,
  SYNTHETIC_NOTICE,
} from "./synthetic.js";

describe("synthetic visits", () => {
  it("gives the same visits for the same seed", () => {
    expect(generateVisits(5, "seed-a")).toEqual(generateVisits(5, "seed-a"));
  });

  it("gives different visits for another seed", () => {
    expect(generateVisits(5, "seed-a")).not.toEqual(generateVisits(5, "seed-b"));
  });

  it("marks every visit as synthetic", () => {
    for (const visit of generateVisits(20)) {
      expect(visit.synthetic).toBe(true);
      expect(visit.notice).toBe(SYNTHETIC_NOTICE);
      expect(visit.patient.syntheticId).toMatch(/^SYN-\d{4}$/);
      expect(visit.attachments.ecg).toContain("synthetic placeholder");
    }
  });

  it("includes a patient who qualifies for the study and one who doesn't", () => {
    const [first, second] = generateVisits(2);
    expect(first?.labs.glucose).toBe(QUALIFYING_GLUCOSE);
    expect(second?.labs.glucose).toBe(NON_QUALIFYING_GLUCOSE);
  });

  it("keeps values in plausible clinical ranges", () => {
    for (const { triage: t, labs: l } of generateVisits(200)) {
      expect(t.heartRate).toBeGreaterThanOrEqual(58);
      expect(t.heartRate).toBeLessThanOrEqual(104);
      expect(t.oxygen).toBeGreaterThanOrEqual(93);
      expect(t.oxygen).toBeLessThanOrEqual(100);
      expect(t.temperatureC).toBeGreaterThanOrEqual(36.1);
      expect(t.temperatureC).toBeLessThanOrEqual(38.4);
      expect(l.glucose).toBeGreaterThanOrEqual(72);
      expect(l.glucose).toBeLessThanOrEqual(210);
      expect(l.creatinine).toBeGreaterThanOrEqual(0.55);
      expect(l.creatinine).toBeLessThanOrEqual(1.4);
    }
  });
});

describe("mapping a visit to the committed record", () => {
  const [visit] = generateVisits(1);
  if (!visit) throw new Error("no visit");

  it("converts values to whole numbers in fixed units", () => {
    const record = toRecord(visit);
    expect(record.glucose).toBe(BigInt(visit.labs.glucose));
    expect(record.temperature).toBe(BigInt(Math.round(visit.triage.temperatureC * 10)));
    expect(record.creatinine).toBe(BigInt(Math.round(visit.labs.creatinine * 100)));
  });

  it("covers the rest of the visit with the details hash", () => {
    const changed = { ...visit, attachments: { ...visit.attachments, ecg: "different" } };
    expect(toRecord(changed).details).not.toEqual(toRecord(visit).details);
  });

  it("gives the same details hash whatever the key order", () => {
    const reordered = JSON.parse(canonicalJson(visit));
    expect(toRecord(reordered).details).toEqual(toRecord(visit).details);
  });

  it("refuses a value that doesn't fit the contract's field", () => {
    expect(() => toRecord({ ...visit, labs: { ...visit.labs, glucose: 70000 } })).toThrow(
      "glucose is out of range",
    );
  });
});
