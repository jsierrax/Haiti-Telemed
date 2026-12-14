import { httpClientProofProvider } from "@midnight-ntwrk/midnight-js-http-client-proof-provider";
import { indexerPublicDataProvider } from "@midnight-ntwrk/midnight-js-indexer-public-data-provider";
import { levelPrivateStateProvider } from "@midnight-ntwrk/midnight-js-level-private-state-provider";
import { NodeZkConfigProvider } from "@midnight-ntwrk/midnight-js-node-zk-config-provider";
import * as ledger from "@midnight-ntwrk/midnight-js-protocol/v9";
import {
  createLedger9MidnightProvider,
  createLedger9WalletProvider,
  type MidnightProviders,
} from "@midnight-ntwrk/midnight-js-types";
import { network } from "./network.js";
import { balanceProven, submitBalanced, type WalletContext } from "./wallet.js";

/** How long a transaction the framework builds stays valid, as Midnight.js 4 fixed it. */
const TTL_SECONDS = 3600;

/**
 * The password of the local private-state store. It holds the contract's maintenance key until the
 * authority is renounced, so a public network needs a real one. The SDK requires at least 16
 * characters with 3 of: upper, lower, digit, symbol.
 */
function privateStatePassword(): string {
  const password = process.env.PRIVATE_STATE_PASSWORD;
  if (password) return password;
  if (network.isPublic) throw new Error(`On ${network.networkId}, set PRIVATE_STATE_PASSWORD`);
  return "Local-Devnet-Only-Password-1";
}

/** Midnight.js providers for a contract whose compiled output is in `zkConfigPath`. */
export function createProviders(ctx: WalletContext, zkConfigPath: string, storeName: string) {
  // The wallet runs its own copy of the ledger, so transactions cross as bytes.
  const walletProvider = createLedger9WalletProvider({
    getCoinPublicKey: () => ctx.shieldedSecretKeys.coinPublicKey,
    getEncryptionPublicKey: () => ctx.shieldedSecretKeys.encryptionPublicKey,
    balanceTx: (tx, ttl) =>
      balanceProven(
        ctx,
        tx.deserialize({ v9: ledger.Transaction }),
        ttl ?? new Date(Date.now() + 30 * 60_000),
      ),
  });
  const midnightProvider = createLedger9MidnightProvider((tx) =>
    submitBalanced(ctx, tx.serialize()),
  );
  const zkConfigProvider = new NodeZkConfigProvider(zkConfigPath);
  return {
    privateStateProvider: levelPrivateStateProvider({
      privateStateStoreName: storeName,
      accountId: ctx.unshieldedKeystore.getBech32Address().toString(),
      privateStoragePasswordProvider: privateStatePassword,
    }),
    publicDataProvider: indexerPublicDataProvider({
      queryURL: network.indexer,
      subscriptionURL: network.indexerWS,
    }),
    zkConfigProvider,
    proofProvider: httpClientProofProvider({ url: network.proofServer, zkConfigProvider }),
    walletProvider,
    midnightProvider,
    config: { networkId: network.networkId, ttlSeconds: TTL_SECONDS },
  } satisfies MidnightProviders;
}
