import { describe, expect, it } from "vitest";
import {
  EntryError,
  inputFromVisit,
  parseValue,
  type VisitInput,
  visitFromInput,
} from "./entry.js";
import { FIELDS } from "./fields.js";
import { generateVisits } from "./synthetic.js";

const spec = (key: string) => {
  const f = FIELDS.find((x) => x.key === key);
  if (!f) throw new Error(key);
  return f;
};

const problem = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    if (err instanceof EntryError) return `${err.field}: ${err.problem}`;
    throw err;
  }
  return "no error";
};

const [example] = generateVisits(1);
if (!example) throw new Error("no example");
const TODAY = new Date("2026-11-01T12:00:00Z");
const valid = (): VisitInput => inputFromVisit(example);

describe("a value as the clinic types it", () => {
  it("takes a point or a comma as the decimal separator", () => {
    expect(parseValue("36.6", spec("temperatureC"))).toBe(36.6);
    expect(parseValue("36,6", spec("temperatureC"))).toBe(36.6);
    expect(parseValue(" 152 ", spec("glucose"))).toBe(152);
  });

  it("refuses more decimals than the field keeps, rather than rounding", () => {
    expect(problem(() => parseValue("36.65", spec("temperatureC")))).toBe(
      "temperatureC: tooManyDecimals",
    );
    expect(problem(() => parseValue("152.5", spec("glucose")))).toBe("glucose: tooManyDecimals");
    expect(parseValue("1.25", spec("creatinine"))).toBe(1.25);
  });

  it("refuses a value outside the contract's limits", () => {
    expect(problem(() => parseValue("101", spec("oxygen")))).toBe("oxygen: outOfRange");
    expect(problem(() => parseValue("256", spec("respiratoryRate")))).toBe(
      "respiratoryRate: outOfRange",
    );
    expect(problem(() => parseValue("70000", spec("glucose")))).toBe("glucose: outOfRange");
    expect(parseValue("100", spec("oxygen"))).toBe(100);
  });

  it("refuses an empty value, text and negative numbers", () => {
    expect(problem(() => parseValue("", spec("glucose")))).toBe("glucose: required");
    expect(problem(() => parseValue("high", spec("glucose")))).toBe("glucose: notANumber");
    expect(problem(() => parseValue("-5", spec("glucose")))).toBe("glucose: notANumber");
    expect(problem(() => parseValue("1e3", spec("glucose")))).toBe("glucose: notANumber");
  });
});

describe("a visit as the clinic enters it", () => {
  it("round-trips an example visit unchanged", () => {
    expect(visitFromInput(valid(), example.clinic, TODAY)).toEqual(example);
  });

  it("needs every measured value", () => {
    const input = valid();
    delete input.values?.creatinine;
    expect(problem(() => visitFromInput(input, example.clinic, TODAY))).toBe(
      "creatinine: required",
    );
  });

  it("checks the patient's details", () => {
    const tooLong = { ...valid(), patient: { ...valid().patient, localId: "x".repeat(41) } };
    expect(problem(() => visitFromInput(tooLong, example.clinic, TODAY))).toBe("localId: tooLong");
    const sex = { ...valid(), patient: { ...valid().patient, sex: "X" } };
    expect(problem(() => visitFromInput(sex, example.clinic, TODAY))).toBe("sex: invalid");
    const language = { ...valid(), patient: { ...valid().patient, language: "" } };
    expect(problem(() => visitFromInput(language, example.clinic, TODAY))).toBe(
      "language: required",
    );
    const age = { ...valid(), patient: { ...valid().patient, age: "131" } };
    expect(problem(() => visitFromInput(age, example.clinic, TODAY))).toBe("age: outOfRange");
  });

  it("refuses an impossible or future visit date", () => {
    expect(
      problem(() => visitFromInput({ ...valid(), visitDate: "2026-02-30" }, example.clinic, TODAY)),
    ).toBe("visitDate: invalid");
    expect(
      problem(() => visitFromInput({ ...valid(), visitDate: "01/11/2026" }, example.clinic, TODAY)),
    ).toBe("visitDate: invalid");
    expect(
      problem(() => visitFromInput({ ...valid(), visitDate: "2026-11-02" }, example.clinic, TODAY)),
    ).toBe("visitDate: future");
    expect(
      visitFromInput({ ...valid(), visitDate: "2026-11-01" }, example.clinic, TODAY).visitDate,
    ).toBe("2026-11-01");
  });

  it("keeps notes optional but limited", () => {
    const none = { ...valid(), notes: {} };
    expect(visitFromInput(none, example.clinic, TODAY).attachments).toEqual({
      ecg: "",
      otoscope: "",
    });
    const long = { ...valid(), notes: { ecg: "x".repeat(501) } };
    expect(problem(() => visitFromInput(long, example.clinic, TODAY))).toBe("ecg: tooLong");
  });
});
