import { describe, expect, it } from "vitest";
import { EXAMPLE_VISIT, PSEUDONYM, VISIT_FIELDS } from "../test/fixtures";
import {
  checkVisit,
  emptyVisit,
  readValue,
  sanitizeNumericInput,
  today,
  warningsOf,
} from "./visitForm";

const { fields, limits } = VISIT_FIELDS;
const spec = (key: string) => {
  const found = fields.find((f) => f.key === key);
  if (!found) throw new Error(`no field ${key}`);
  return found;
};

describe("the visit form", () => {
  it("reads a point or a comma, and refuses extra decimals and out-of-range values", () => {
    expect(readValue("36,6", spec("temperatureC"))).toEqual({ value: 36.6, problem: null });
    expect(readValue("36.65", spec("temperatureC")).problem).toBe("tooManyDecimals");
    expect(readValue("101", spec("oxygen")).problem).toBe("outOfRange");
    expect(readValue("", spec("oxygen")).problem).toBe("required");
    expect(readValue("abc", spec("oxygen")).problem).toBe("notANumber");
  });

  it("strips letters and extra decimals as the user types or pastes numeric values", () => {
    expect(sanitizeNumericInput("47abc", 0)).toBe("47");
    expect(sanitizeNumericInput("126.5 mg/dL", 0)).toBe("1265");
    expect(sanitizeNumericInput("abc", 0)).toBe("");
    expect(sanitizeNumericInput("36.85", 1)).toBe("36.8");
    expect(sanitizeNumericInput("36,85 °C", 1)).toBe("36,8");
    expect(sanitizeNumericInput("1.049", 2)).toBe("1.04");
    expect(sanitizeNumericInput("1.2.3", 2)).toBe("1.23");
  });

  it("lists every field to correct in an empty form", () => {
    // The empty form's date is today, so check it against today: a fixed date here made the test
    // fail from the next day on, when the default date became "in the future".
    const problems = checkVisit(emptyVisit(), "", fields, limits, today());
    expect(problems.patientRef).toBe("required");
    expect(problems.localId).toBe("required");
    expect(problems.sex).toBe("required");
    expect(problems.glucose).toBe("required");
    // The pseudonym, the patient's ID, age, sex and language, then every measured value. The
    // date defaults to today, so it's valid.
    expect(Object.keys(problems)).toHaveLength(5 + fields.length);
  });

  it("accepts a complete visit", () => {
    expect(checkVisit(EXAMPLE_VISIT, PSEUDONYM, fields, limits, "2026-11-01")).toEqual({});
  });

  it("refuses a pseudonym that isn't 64 hexadecimal characters, and a future date", () => {
    const p = checkVisit(
      { ...EXAMPLE_VISIT, visitDate: "2026-11-02" },
      "xyz",
      fields,
      limits,
      "2026-11-01",
    );
    expect(p).toEqual({ patientRef: "invalid", visitDate: "future" });
  });

  it("warns about unusual values without refusing them", () => {
    const w = warningsOf(EXAMPLE_VISIT, fields);
    expect(w.map((x) => x.field)).toEqual(["glucose"]);
    const low = warningsOf(
      { ...EXAMPLE_VISIT, values: { ...EXAMPLE_VISIT.values, diastolic: "130" } },
      fields,
    );
    expect(low.map((x) => `${x.field}:${x.kind}`)).toContain("diastolic:diastolic");
  });
});
