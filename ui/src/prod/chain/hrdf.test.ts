import { afterEach, describe, expect, it, vi } from "vitest";
import { failureOf } from "../action";
import { payWithHrdf, ServiceError } from "./hrdf";

afterEach(() => vi.unstubAllGlobals());

describe("HRDF pays", () => {
  it("returns the transaction's identifier", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ txId: "abc" })));
    await expect(payWithHrdf("http://hrdf.test", "00")).resolves.toBe("abc");
  });

  it("tells the daily limit apart from other refusals", async () => {
    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ error: "limit" }), { status: 429 }),
    );
    const limit = await payWithHrdf("http://hrdf.test", "00").catch((e: unknown) => e);
    expect(limit).toBeInstanceOf(ServiceError);
    expect(failureOf(limit)).toEqual({ kind: "limit" });

    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ error: "not this" }), { status: 403 }),
    );
    const refused = await payWithHrdf("http://hrdf.test", "00").catch((e: unknown) => e);
    expect(failureOf(refused)).toEqual({ kind: "service", detail: "not this" });
  });

  it("says when the service can't be reached", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    const err = await payWithHrdf("http://hrdf.test", "00").catch((e: unknown) => e);
    expect(failureOf(err)).toEqual({ kind: "service", detail: "TypeError: Failed to fetch" });
  });
});
