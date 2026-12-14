import { describe, expect, it } from "vitest";
import { parseRequestCode, studyNameOf } from "./requestCode";

const STUDY = Buffer.from("FIU diabetes study".padEnd(32, " ")).toString("hex");
const SECRET = "ab".repeat(32);

describe("a researcher's request code", () => {
  it("gives the study and the request secret", () => {
    expect(parseRequestCode(` tsr1.${STUDY}.${SECRET.toUpperCase()} `)).toEqual({
      study: STUDY,
      requestSecret: SECRET,
    });
  });

  it("refuses anything else", () => {
    expect(parseRequestCode("")).toBeNull();
    expect(parseRequestCode(`tsr2.${STUDY}.${SECRET}`)).toBeNull();
    expect(parseRequestCode(`tsr1.${STUDY}.${SECRET.slice(2)}`)).toBeNull();
  });

  it("reads the study's name from its ID", () => {
    expect(studyNameOf(STUDY)).toBe("FIU diabetes study");
  });
});
