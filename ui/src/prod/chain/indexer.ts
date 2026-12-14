/*
  Reading the contract from the indexer: one GraphQL query, by plain fetch, so the page needs no
  GraphQL client or WebSocket. It returns the contract's state, the zswap state and the ledger
  parameters, which is what building a call needs, and the contract's public ledger.
*/
import { ContractState } from "@midnight-ntwrk/compact-runtime";
import {
  type PublicDataProvider,
  SerializedContractState,
  SerializedLedgerParameters,
  SerializedZswapChainState,
} from "@midnight-ntwrk/midnight-js-types";
import { type Ledger, ledger } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { fromHex } from "../vault";

const QUERY = `query ($address: HexEncoded!) {
  contractAction(address: $address) { state zswapState transaction { block { ledgerParameters protocolVersion } } }
}`;

type Row = {
  state: string;
  zswapState: string;
  transaction?: { block?: { ledgerParameters?: string; protocolVersion?: number } };
};

/** One indexer address, or several to try in order (wallet first, then HRDF's proxy). */
export type IndexerSource = string | readonly string[];

/** The indexer couldn't be reached, or has no such contract. */
export class IndexerError extends Error {
  constructor(
    readonly problem: "unreachable" | "no contract",
    detail = "",
    readonly status?: number,
  ) {
    super(detail ? `${problem}: ${detail}` : problem);
    this.name = "IndexerError";
  }
}

/*
  Indexer addresses that refused browser reads in this session (e.g. an expired 1AM session token
  returning HTTP 401, or a decommissioned endpoint returning 410). When a fallback is available,
  later polls skip straight to it instead of repeating the refused request every 15 seconds.
*/
const rejected = new Set<string>();
const PERMANENT_REFUSAL = new Set([401, 403, 410]);

/** For tests: forget which indexer addresses failed earlier. */
export function forgetRejectedIndexers(): void {
  rejected.clear();
}

async function latestFrom(url: string, address: string, fetchFn: typeof fetch): Promise<Row> {
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { address } }),
    });
  } catch (err) {
    throw new IndexerError("unreachable", String(err));
  }
  if (!res.ok) throw new IndexerError("unreachable", `HTTP ${res.status}`, res.status);
  const body = (await res.json()) as { data?: { contractAction: Row | null }; errors?: unknown };
  const row = body.data?.contractAction;
  if (!row) throw new IndexerError("no contract", address);
  return row;
}

async function latest(source: IndexerSource, address: string, fetchFn: typeof fetch): Promise<Row> {
  const list = typeof source === "string" ? [source] : source;
  const order = [...list.filter((u) => !rejected.has(u)), ...list.filter((u) => rejected.has(u))];
  let lastError: unknown;
  for (const url of order) {
    try {
      const row = await latestFrom(url, address, fetchFn);
      rejected.delete(url);
      return row;
    } catch (err) {
      if (err instanceof IndexerError && err.problem === "no contract") throw err;
      if (
        err instanceof IndexerError &&
        err.status !== undefined &&
        PERMANENT_REFUSAL.has(err.status)
      ) {
        rejected.add(url);
      }
      lastError = err;
    }
  }
  throw lastError ?? new IndexerError("unreachable", "no indexer");
}

/**
 * Enough of a PublicDataProvider to build a call: the states at the contract's latest action.
 * Midnight.js 5 passes states around as bytes tagged with the ledger that wrote them; this page
 * only speaks ledger 9.
 */
export function indexerStates(
  url: IndexerSource,
  fetchFn: typeof fetch = fetch,
): PublicDataProvider {
  return {
    async queryZSwapAndContractState(address: string) {
      const row = await latest(url, address, fetchFn);
      const block = row.transaction?.block;
      if (!block?.ledgerParameters || block.protocolVersion === undefined) {
        throw new IndexerError("unreachable", "no ledger parameters");
      }
      return {
        protocolVersion: block.protocolVersion,
        contractState: SerializedContractState.fromBytes("v9", fromHex(row.state)),
        zswapChainState: SerializedZswapChainState.fromBytes("v9", fromHex(row.zswapState)),
        ledgerParameters: SerializedLedgerParameters.fromBytes(
          "v9",
          fromHex(block.ledgerParameters),
        ),
      };
    },
  } as unknown as PublicDataProvider;
}

/** The contract's public ledger, as anyone can read it. */
export async function readLedger(
  url: IndexerSource,
  address: string,
  fetchFn: typeof fetch = fetch,
): Promise<Ledger> {
  const row = await latest(url, address, fetchFn);
  return ledger(ContractState.deserialize(fromHex(row.state)).data);
}
