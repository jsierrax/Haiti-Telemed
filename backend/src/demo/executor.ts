import type { Contract, Ledger, PrivateState } from "@telesphoros/contract";

export type CircuitName = keyof Contract<PrivateState>["circuits"] & string;

export type CircuitArgs<K extends CircuitName> =
  Parameters<Contract<PrivateState>["circuits"][K]> extends [unknown, ...infer A] ? A : never;

/** What a submitted call left behind: the transaction's bytes, for privacy checks. */
export type CallReceipt = {
  /** The transaction ID on the network, or a local label on the simulator. */
  txId: string;
  /** The serialized transaction, exactly as submitted. Empty on the simulator. */
  txBytes: Uint8Array;
};

/**
 * Runs Telesphoros circuits. Each party (administrator, clinic, patients) has its own private
 * state; one shared wallet pays every party's fees, so no fee payment links a patient's actions
 * (doc/SECURITY_REVIEW.md, finding 3). Implemented by the local simulator (no network, no
 * proofs) and by a real Midnight network (proven transactions).
 */
export interface Executor {
  /** "simulator" or the Midnight network ID. */
  readonly network: string;
  /** Deploys a new contract administered by `adminState`'s secret; returns its address. */
  deploy(adminState: PrivateState, adminId: Uint8Array): Promise<string>;
  /** Connects to an already deployed contract. */
  connect(address: string): Promise<void>;
  /** Runs `circuit` as `party` with `state`; returns the party's new private state. */
  call<K extends CircuitName>(
    party: string,
    state: PrivateState,
    circuit: K,
    ...args: CircuitArgs<K>
  ): Promise<{ state: PrivateState; receipt: CallReceipt }>;
  /** The contract's public ledger, as anyone can read it. */
  ledger(): Promise<Ledger>;
  /** The contract's full public state, serialized: everything anyone can see. */
  publicStateBytes(): Promise<Uint8Array>;
  close(): Promise<void>;
}
