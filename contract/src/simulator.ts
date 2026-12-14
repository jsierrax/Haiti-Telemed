import {
  type ChargedState,
  type CircuitContext,
  type ConstructorContext,
  type ContractState,
  createCircuitContext,
  createConstructorContext,
  sampleContractAddress,
} from "@midnight-ntwrk/compact-runtime";

type CircuitFn<PS> = (
  context: CircuitContext<PS>,
  ...args: never[]
) => Promise<{ result: unknown; context: CircuitContext<PS> }>;

/** What every compiled contract looks like to the simulator. */
type CompiledContract<PS> = {
  circuits: Record<string, CircuitFn<PS>>;
  initialState(
    context: ConstructorContext<PS>,
    ...args: never[]
  ): Promise<{ currentContractState: ContractState; currentPrivateState: PS }>;
};

export type Rest<F> = F extends (first: never, ...rest: infer A) => unknown ? A : never;

/**
 * Runs a compiled contract locally, without a network or proofs.
 * Each call threads the ledger state and private state into the next one.
 */
export class Simulator<PS, C extends CompiledContract<PS>> {
  readonly address = sampleContractAddress();
  /** Current ledger state; pass it to the contract's `ledger()` to read it. */
  state: ChargedState;
  privateState: PS;
  /** Block time, in seconds, seen by the next call. */
  time = 0;

  private constructor(
    readonly contract: C,
    private coinPublicKey: string,
    init: { currentContractState: ContractState; currentPrivateState: PS },
  ) {
    this.state = init.currentContractState.data;
    this.privateState = init.currentPrivateState;
  }

  static async deploy<PS, C extends CompiledContract<PS>>(
    contract: C,
    privateState: PS,
    ...args: Rest<C["initialState"]>
  ): Promise<Simulator<PS, C>> {
    const coinPublicKey = "00".repeat(32);
    const init = await contract.initialState(
      createConstructorContext(privateState, coinPublicKey),
      ...(args as unknown as never[]),
    );
    return new Simulator<PS, C>(contract, coinPublicKey, init);
  }

  /** Acts as a different user from now on: a new coin public key and private state. */
  as(coinPublicKey: string, privateState: PS): this {
    this.coinPublicKey = coinPublicKey;
    this.privateState = privateState;
    return this;
  }

  async call<K extends keyof C["circuits"] & string>(
    circuit: K,
    ...args: Rest<C["circuits"][K]>
  ): Promise<Awaited<ReturnType<C["circuits"][K]>>["result"]> {
    const context = createCircuitContext<PS>({
      circuitId: circuit,
      contractAddress: this.address,
      coinPublicKeyOrZswapState: this.coinPublicKey,
      contractState: this.state,
      privateState: this.privateState,
      time: this.time,
    });
    const fn = this.contract.circuits[circuit] as CircuitFn<PS>;
    const out = await fn(context, ...(args as unknown as never[]));
    this.state = out.context.callContext.currentQueryContext.state;
    this.privateState = out.context.callContext.currentPrivateState as PS;
    return out.result as Awaited<ReturnType<C["circuits"][K]>>["result"];
  }
}
