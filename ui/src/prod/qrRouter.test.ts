import { describe, expect, it } from "vitest";
import { encodeClinicQr, parseQrPayload } from "./qrRouter";

const HEX_A = "aa".repeat(32);
const HEX_B = "bb".repeat(32);

describe("qrRouter", () => {
  it("parses typed clinic IDs and legacy 64-hex clinic IDs", () => {
    expect(encodeClinicQr(HEX_A)).toBe(`tsc1.${HEX_A}`);
    expect(parseQrPayload(`tsc1.${HEX_A}`)).toEqual({ kind: "clinic", clinicId: HEX_A });
    expect(parseQrPayload(HEX_A, "clinic")).toEqual({ kind: "clinic", clinicId: HEX_A });
  });

  it("parses typed patient cards (tpc1, tsp1) and legacy 64-hex pseudonyms with patientCard hint", () => {
    expect(parseQrPayload(`tpc1.${HEX_A}.${HEX_B}`)).toEqual({
      kind: "patientCard",
      raw: `tpc1.${HEX_A}.${HEX_B}`,
      patientRef: HEX_A,
      encPub: HEX_B,
    });
    expect(parseQrPayload(`tsp1.${HEX_A}`)).toEqual({
      kind: "patientCard",
      raw: HEX_A,
      patientRef: HEX_A,
      encPub: null,
    });
    expect(parseQrPayload(HEX_A, "patientCard")).toEqual({
      kind: "patientCard",
      raw: HEX_A,
      patientRef: HEX_A,
      encPub: null,
    });
  });

  it("parses researcher request codes (tsr1)", () => {
    const code = `tsr1.${HEX_A}.${HEX_B}`;
    expect(parseQrPayload(code)).toEqual({
      kind: "request",
      code,
      study: HEX_A,
      requestSecret: HEX_B,
    });
  });

  it("parses sealed visit copies with or without the tsv1 prefix", () => {
    const sealed = JSON.stringify({
      type: "telesphoros-visit",
      format: 2,
      enc: "x25519",
      clinicId: HEX_A,
      epk: "AAAA",
      iv: "BBBB",
      ct: "CCCC",
    });
    expect(parseQrPayload(sealed).kind).toBe("visitCopy");
    expect(parseQrPayload(`tsv1.${sealed}`).kind).toBe("visitCopy");
  });

  it("returns unknown for garbage or malformed prefixes", () => {
    expect(parseQrPayload("")).toEqual({ kind: "unknown", raw: "" });
    expect(parseQrPayload("tsc1.short")).toEqual({ kind: "unknown", raw: "tsc1.short" });
    expect(parseQrPayload("hello world")).toEqual({ kind: "unknown", raw: "hello world" });
  });
});
