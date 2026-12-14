import { describe, expect, it } from "vitest";
import { Contract, ledger } from "../managed/smoke/contract/index.js";
import { Simulator } from "../simulator.js";

describe("toolchain smoke test", () => {
  it("runs a compiled circuit and updates the ledger", async () => {
    const sim = await Simulator.deploy(new Contract({}), {});
    await sim.call("increment");
    await sim.call("increment");
    expect(ledger(sim.state).count).toBe(2n);
  });
});
