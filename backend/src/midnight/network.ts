import { normalizePhrase, phraseToSeed, readPhraseFile } from "./phrase.js";

/**
 * The Midnight networks the demo can target, chosen with MIDNIGHT_NETWORK (default: the local
 * devnet started by devnet/compose.yml). Endpoints are from docs.midnight.network, "Networks and
 * environments", checked on 2026-10-31. Midnight retired its own Preprod endpoints on 9 October
 * 2026, so Preprod is reached through Blockfrost and needs BLOCKFROST_PROJECT_ID. Any endpoint can
 * be overridden with its env var.
 */
type Endpoints = { indexer: string; indexerWS: string; node: string };

const blockfrost = (name: string): Endpoints => {
  const token = process.env.BLOCKFROST_PROJECT_ID?.trim();
  if (!token) throw new Error(`${name} is reached through Blockfrost: set BLOCKFROST_PROJECT_ID`);
  // Blockfrost project IDs carry their network; a token for another network is rejected.
  if (!token.startsWith(`night${name}`)) {
    throw new Error(
      `BLOCKFROST_PROJECT_ID is not a Midnight ${name} project ID (those start with "night${name}"). ` +
        `Create a Midnight ${name} project on blockfrost.io.`,
    );
  }
  const q = `project_id=${encodeURIComponent(token)}`;
  return {
    indexer: `https://midnight-${name}.blockfrost.io/api/v0?${q}`,
    indexerWS: `wss://midnight-${name}.blockfrost.io/api/v0/ws?${q}`,
    node: `wss://rpc.midnight-${name}.blockfrost.io?${q}`,
  };
};

const known: Record<string, () => Endpoints> = {
  undeployed: () => ({
    indexer: "http://127.0.0.1:8088/api/v4/graphql",
    indexerWS: "ws://127.0.0.1:8088/api/v4/graphql/ws",
    node: "ws://127.0.0.1:9944",
  }),
  preview: () => ({
    indexer: "https://indexer.preview.midnight.network/api/v4/graphql",
    indexerWS: "wss://indexer.preview.midnight.network/api/v4/graphql/ws",
    node: "wss://rpc.preview.midnight.network",
  }),
  preprod: () => blockfrost("preprod"),
};

const networkId = process.env.MIDNIGHT_NETWORK ?? "undeployed";
const endpoints = known[networkId];
if (!endpoints) {
  throw new Error(`MIDNIGHT_NETWORK=${networkId} is not one of: ${Object.keys(known).join(", ")}`);
}
const chosen = endpoints();

/** The network the demo run against. */
export const network = {
  networkId,
  /** True for any network other than the local devnet. */
  isPublic: networkId !== "undeployed",
  indexer: process.env.MIDNIGHT_INDEXER_URL ?? chosen.indexer,
  indexerWS: process.env.MIDNIGHT_INDEXER_WS_URL ?? chosen.indexerWS,
  node: process.env.MIDNIGHT_NODE_URL ?? chosen.node,
  // Public networks have no shared proof server: run one locally (docs: "Proof server").
  proofServer: process.env.MIDNIGHT_PROOF_SERVER_URL ?? "http://127.0.0.1:6300",
} as const;

/**
 * The local devnet's `dev` preset pre-mints NIGHT to the wallet derived from this seed.
 * LOCAL DEVNET ONLY: the seed is public, never use it on a public network.
 */
export const GENESIS_SEED = "0000000000000000000000000000000000000000000000000000000000000001";

/** True when the environment names a wallet (WALLET_PHRASE_FILE, WALLET_PHRASE or WALLET_SEED). */
export function walletConfigured(): boolean {
  return Boolean(
    process.env.WALLET_PHRASE_FILE || process.env.WALLET_PHRASE || process.env.WALLET_SEED,
  );
}

/**
 * The seed of the wallet that pays fees. On the local devnet it is the genesis wallet. On a
 * public network it comes from WALLET_PHRASE_FILE (a file `npm run wallet:new` wrote, outside the
 * repository), WALLET_PHRASE (the 24 words of a Lace wallet) or WALLET_SEED (hex), never from a
 * file in the repository.
 */
export function walletSeed(): string {
  const file = process.env.WALLET_PHRASE_FILE?.trim();
  if (file) return phraseToSeed(readPhraseFile(file));
  const phrase = process.env.WALLET_PHRASE;
  if (phrase?.trim()) return phraseToSeed(normalizePhrase(phrase, "WALLET_PHRASE"));
  const seed = process.env.WALLET_SEED;
  if (seed) {
    if (!/^[0-9a-fA-F]{64,128}$/.test(seed)) throw new Error("WALLET_SEED must be hex");
    return seed;
  }
  if (network.isPublic) {
    throw new Error(
      `On ${network.networkId}, set WALLET_PHRASE_FILE, WALLET_PHRASE or WALLET_SEED to a funded wallet`,
    );
  }
  return GENESIS_SEED;
}
