import { describe, expect, it } from "vitest";
import { refusalOf } from "./call";

describe("the contract's refusals", () => {
  it("finds an assert's message in the runtime's wrapped error", () => {
    const inner = new Error("failed assert: not the administrator");
    const outer = new Error("Error executing circuit 'createStudy'", { cause: inner });
    expect(refusalOf(outer)).toBe("not the administrator");
  });

  it("finds a witness's error", () => {
    expect(refusalOf(new Error("Error: not a registered clinic"))).toBe("not a registered clinic");
  });

  it("is null for any other failure", () => {
    expect(refusalOf(new Error("indexer: HTTP 502"))).toBeNull();
    expect(refusalOf(undefined)).toBeNull();
  });
});
