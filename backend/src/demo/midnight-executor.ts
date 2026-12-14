import { ContractState } from "@midnight-ntwrk/compact-runtime";
import { deployContract, findDeployedContract } from "@midnight-ntwrk/midnight-js-contracts";
import { CompiledContract } from "@midnight-ntwrk/midnight-js-protocol/v9/compact-js";
import { Contract, ledger, type PrivateState, witnesses } from "@telesphoros/contract";
import { createProviders } from "../midnight/providers.js";
import type { WalletContext } from "../midnight/wallet.js";
import type { CallReceipt, CircuitArgs, CircuitName, Executor } from "./executor.js";

type Providers = ReturnType<typeof createProviders>;

type CallTx = Record<
  string,
  (...args: unknown[]) => Promise<{ public: { txId: string; tx: { serialize(): Uint8Array } } }>
>;

/** The compiled contract with its witnesses, reading proving keys from `assets`. */
function compiled(assets: string) {
  return CompiledContract.make("telesphoros", Contract<PrivateState>).pipe(
    CompiledContract.withWitnesses(witnesses as never),
    CompiledContract.withCompiledFileAssets(assets),
  );
}

/** DUST is projected ahead of block time: retry a fee shortfall while the next block lands. */
async function retryOnDust<T>(step: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step();
    } catch (err) {
      const text = `${err} ${(err as { cause?: unknown }).cause ?? ""}`;
      const dustShort = /Not enough Dust|Insufficient Funds|could not balance dust/.test(text);
      if (!dustShort || attempt >= 20) throw err;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/**
 * Submits proven transactions to a Midnight network. Every party's private state is kept in the
 * SDK's local private-state store under the party's name; the wallet in `ctx` pays every fee.
 */
export class MidnightExecutor implements Executor {
  private readonly providers: Providers;
  private readonly contract: ReturnType<typeof compiled>;
  private address: string | null = null;
  private readonly connections = new Map<string, CallTx>();

  constructor(
    readonly network: string,
    private readonly ctx: WalletContext,
    assets: string,
    storeName: string,
  ) {
    this.providers = createProviders(ctx, assets, storeName);
    this.contract = compiled(assets);
  }

  /** Each party's private state, as the SDK's store keeps it for the live contract. */
  private get privateStates() {
    return this.providers.privateStateProvider.forContract(this.live);
  }

  private get live(): string {
    if (!this.address) throw new Error("no contract deployed or connected yet");
    return this.address;
  }

  async deploy(adminState: PrivateState, adminId: Uint8Array): Promise<string> {
    const deployed = await retryOnDust(() =>
      deployContract(
        this.providers as never,
        {
          compiledContract: this.contract as never,
          args: [adminId],
          privateStateId: "admin",
          initialPrivateState: adminState,
        } as never,
      ),
    );
    this.address = (
      deployed as { deployTxData: { public: { contractAddress: string } } }
    ).deployTxData.public.contractAddress;
    return this.address;
  }

  async connect(address: string): Promise<void> {
    const read = await this.providers.publicDataProvider.queryContractState(address);
    if (!read) throw new Error(`no contract at ${address} on ${this.network}`);
    this.address = address;
  }

  /** The contract handle for `party`, which signs calls with `party`'s private state. */
  private async handle(party: string, state: PrivateState): Promise<CallTx> {
    await this.privateStates.set(party, state);
    const known = this.connections.get(party);
    if (known) return known;
    const found = (await findDeployedContract(
      this.providers as never,
      {
        compiledContract: this.contract as never,
        contractAddress: this.live,
        privateStateId: party,
      } as never,
    )) as unknown as { callTx: CallTx };
    this.connections.set(party, found.callTx);
    return found.callTx;
  }

  async call<K extends CircuitName>(
    party: string,
    state: PrivateState,
    circuit: K,
    ...args: CircuitArgs<K>
  ): Promise<{ state: PrivateState; receipt: CallReceipt }> {
    const callTx = await this.handle(party, state);
    const fn = callTx[circuit];
    if (!fn) throw new Error(`no circuit ${circuit}`);
    const result = await retryOnDust(() => fn(...args));
    const next = (await this.privateStates.get(party)) as PrivateState | null;
    return {
      state: next ?? state,
      receipt: { txId: result.public.txId, txBytes: result.public.tx.serialize() },
    };
  }

  /** The contract's state as the indexer serves it: bytes, tagged with the ledger that wrote them. */
  private async contractState() {
    const read = await this.providers.publicDataProvider.queryContractState(this.live);
    if (!read) throw new Error(`no contract at ${this.live}`);
    return read.contractState;
  }

  async ledger() {
    return ledger((await this.contractState()).deserialize({ v9: ContractState }).data);
  }

  async publicStateBytes(): Promise<Uint8Array> {
    return (await this.contractState()).serialize();
  }

  async close(): Promise<void> {
    await this.ctx.close();
  }
}
