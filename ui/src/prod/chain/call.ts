/*
  One action, up to the proof (doc/PREPROD_UI_FLOW.md, "One action"): read the contract's state,
  build the call in the page with the party's private state, then prove it. Building runs the
  circuit here first, so a call the contract would refuse fails before anything is sent anywhere.

  No wallet is needed: the contract's circuits never use the caller's coin keys, so a page without
  a wallet passes empty ones.
*/
import {
  createUnprovenCallTxFromInitialStates,
  getPublicStates,
} from "@midnight-ntwrk/midnight-js-contracts";
import { CompiledContract } from "@midnight-ntwrk/midnight-js-protocol/v9/compact-js";
import { createLedger9ProofProvider, type UnprovenTx } from "@midnight-ntwrk/midnight-js-types";
import { Contract } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { type PrivateState, witnesses } from "@telesphoros/contract/witnesses";
import { toHex } from "../vault";
import { type IndexerSource, indexerStates } from "./indexer";
import type { ProverHandle } from "./provers";
import { ZK_BASE, zkFiles } from "./zk";

export const CIRCUITS = [
  "registerClinic",
  "approveResearcher",
  "openRequest",
  "recordVisit",
  "createStudy",
  "grantConsent",
  "revokeConsent",
  "proveEligibility",
] as const;
export type CircuitName = (typeof CIRCUITS)[number];

/** How long a transaction built here stays valid, as Midnight.js 4 fixed it. */
const TTL_SECONDS = 3600;

/** Neither key is used by the contract's circuits, which make no coins. */
export const NO_WALLET = {
  coinPublicKey: "00".repeat(32),
  encryptionPublicKey: "00".repeat(32),
};

const compiled = CompiledContract.make("telesphoros", Contract<PrivateState>).pipe(
  CompiledContract.withWitnesses(witnesses as never),
  CompiledContract.withCompiledFileAssets(ZK_BASE),
);

export type CallRequest = {
  readonly networkId: string;
  /** The indexer's GraphQL address(es), from the wallet and/or HRDF's service. */
  readonly indexer: IndexerSource;
  readonly contract: string;
  readonly circuit: CircuitName;
  readonly args: readonly unknown[];
  readonly privateState: PrivateState;
  readonly fetchFn?: typeof fetch;
};

/** The circuit refused the call: its own message, such as "not the administrator". */
export class RefusedError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "RefusedError";
  }
}

/** The contract's message in an error from running a circuit, or null. */
export function refusalOf(err: unknown): string | null {
  // The runtime wraps the assert's error: look at each error in the chain on its own.
  for (
    let e: unknown = err, depth = 0;
    e && depth < 5;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    const text = e instanceof Error ? e.message : String(e);
    const m = /failed assert: (.+)/.exec(text);
    if (m?.[1]) return m[1].trim();
    // A witness of this contract throws one of these when the party's data doesn't fit.
    for (const known of WITNESS_ERRORS) if (text.includes(known)) return known;
  }
  return null;
}

const WITNESS_ERRORS = [
  "not a registered clinic",
  "not an approved researcher",
  "no visit on this device",
  "the record does not match a recorded visit",
];

/** Runs the circuit against the contract's current state: the unproven transaction. */
export async function buildCall(r: CallRequest): Promise<UnprovenTx> {
  const states = await getPublicStates(indexerStates(r.indexer, r.fetchFn), r.contract);
  try {
    const data = await createUnprovenCallTxFromInitialStates(
      zkFiles(),
      {
        compiledContract: compiled,
        circuitId: r.circuit,
        contractAddress: r.contract,
        args: r.args,
        coinPublicKey: NO_WALLET.coinPublicKey,
        initialContractState: states.contractState,
        initialZswapChainState: states.zswapChainState,
        ledgerParameters: states.ledgerParameters,
        initialPrivateState: r.privateState,
        config: { networkId: r.networkId, ttlSeconds: TTL_SECONDS },
      } as never,
      NO_WALLET.encryptionPublicKey as never,
    );
    return data.private.unprovenTx;
  } catch (err) {
    const reason = refusalOf(err);
    if (reason) throw new RefusedError(reason);
    throw err;
  }
}

/** Proves the transaction: the proven, unpaid transaction, as hex, for whoever pays. */
export async function proveCall(tx: UnprovenTx, prover: ProverHandle): Promise<string> {
  const proven = await createLedger9ProofProvider(prover.proving).proveTx(tx);
  return toHex(proven.serialize());
}
