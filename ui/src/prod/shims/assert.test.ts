import { describe, expect, it } from "vitest";
import assert from "./assert";

describe("assert, for the browser", () => {
  it("passes a true condition and throws on a false one", () => {
    expect(() => assert(1)).not.toThrow();
    expect(() => assert(0, "bad length")).toThrow("bad length");
    expect(() => assert(false)).toThrow("Assertion failed");
  });
});
