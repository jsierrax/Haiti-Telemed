import { ContractState } from "@midnight-ntwrk/compact-runtime";
import { Contract, ledger, type PrivateState, Simulator, witnesses } from "@telesphoros/contract";
import type { CallReceipt, CircuitArgs, CircuitName, Executor } from "./executor.js";

/** Runs the circuits locally, without a network or proofs: for tests and an offline demo. */
export class SimulatorExecutor implements Executor {
  readonly network = "simulator";
  private sim: Simulator<PrivateState, Contract<PrivateState>> | null = null;
  private calls = 0;

  private get live() {
    if (!this.sim) throw new Error("no contract deployed yet");
    return this.sim;
  }

  async deploy(adminState: PrivateState, adminId: Uint8Array): Promise<string> {
    this.sim = await Simulator.deploy(new Contract<PrivateState>(witnesses), adminState, adminId);
    return this.sim.address;
  }

  async connect(): Promise<void> {
    throw new Error("the simulator keeps its contract in memory: deploy in the same session");
  }

  async call<K extends CircuitName>(
    party: string,
    state: PrivateState,
    circuit: K,
    ...args: CircuitArgs<K>
  ): Promise<{ state: PrivateState; receipt: CallReceipt }> {
    const sim = this.live;
    sim.as(Buffer.from(party.padEnd(32, "\0").slice(0, 32)).toString("hex"), state);
    await sim.call(circuit, ...(args as never));
    return {
      state: sim.privateState,
      receipt: { txId: `simulated-${++this.calls}`, txBytes: new Uint8Array() },
    };
  }

  async ledger() {
    return ledger(this.live.state);
  }

  async publicStateBytes(): Promise<Uint8Array> {
    const state = new ContractState();
    state.data = this.live.state;
    return state.serialize();
  }

  async close(): Promise<void> {}
}
