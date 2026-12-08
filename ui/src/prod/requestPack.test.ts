import { describe, expect, it } from "vitest";
import { makeRequestPack, nextAvailableCode, parseRequestPack } from "./requestPack";

const STUDY = "aa".repeat(32);
const OTHER_STUDY = "ff".repeat(32);
const S1 = "11".repeat(32);
const S2 = "22".repeat(32);
const S3 = "33".repeat(32);

describe("researcher request pack", () => {
  it("creates, deduplicates, parses, and dispenses single-use request codes", () => {
    const pack = makeRequestPack({
      study: STUDY,
      studyName: "FIU diabetes 2026",
      codes: [
        `tsr1.${STUDY}.${S1}`,
        `tsr1.${STUDY}.${S1}`,
        `tsr1.${STUDY}.${S2}`,
        `tsr1.${OTHER_STUDY}.${S3}`,
      ],
    });
    expect(pack.codes).toEqual([`tsr1.${STUDY}.${S1}`, `tsr1.${STUDY}.${S2}`]);

    const reparsed = parseRequestPack(JSON.stringify(pack));
    expect(reparsed).toEqual(pack);

    const stored = {
      id: "pack-1",
      study: pack.study,
      studyName: pack.studyName,
      importedAt: pack.createdAt,
      codes: pack.codes,
      dispensed: [],
    };
    expect(nextAvailableCode(stored)).toEqual({ code: `tsr1.${STUDY}.${S1}`, remaining: 2 });
    // Skip codes already answered on-chain
    expect(nextAvailableCode(stored, new Set([`tsr1.${STUDY}.${S1}`]))).toEqual({
      code: `tsr1.${STUDY}.${S2}`,
      remaining: 1,
    });
    // Exhausted once dispensed
    expect(
      nextAvailableCode({ ...stored, dispensed: [`tsr1.${STUDY}.${S1}`, `tsr1.${STUDY}.${S2}`] }),
    ).toEqual({ code: null, remaining: 0 });
  });

  it("rejects malformed or empty request packs", () => {
    expect(parseRequestPack("not json")).toBeNull();
    expect(parseRequestPack(JSON.stringify({ type: "wrong" }))).toBeNull();
    expect(
      parseRequestPack(
        JSON.stringify({
          type: "telesphoros-request-pack",
          format: 1,
          study: STUDY,
          studyName: "Empty",
          codes: [],
        }),
      ),
    ).toBeNull();
  });
});
