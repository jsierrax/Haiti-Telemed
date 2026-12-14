import { Buffer } from "node:buffer";
import * as ledger from "@midnight-ntwrk/midnight-js-protocol/v9";
import {
  createKeystore,
  DustWallet,
  isInsufficientDustForFeeError,
  NoOpTransactionHistoryStorage,
  ProtocolVersion,
  PublicKey,
  ShieldedWallet,
  UnshieldedWallet,
  WalletFacade,
  WalletSeeds,
  WalletTransaction,
} from "@midnightntwrk/wallet-sdk";
import { Option } from "effect";
import * as Rx from "rxjs";
import { findDustTimelineStart } from "./dust-timeline.js";
import { network } from "./network.js";
import {
  loadWalletState,
  walletStateEnabled,
  walletStateFile,
  walletStateSaver,
} from "./wallet-state.js";

/**
 * Everything a wallet starts from, derived from one master seed (hex): the three per-wallet seeds
 * the wallet SDK starts from, and the keys the DApp needs to name the wallet and sign for it.
 * Deriving them starts nothing, so it also serves the offline stand-in wallet.
 */
export function deriveKeys(seed: string, networkId: string = network.networkId) {
  const seeds = WalletSeeds.fromMasterSeed(Buffer.from(seed, "hex"));
  return {
    seeds,
    shieldedSecretKeys: ledger.ZswapSecretKeys.fromSeed(seeds.shielded),
    dustSecretKey: ledger.DustSecretKey.fromSeed(seeds.dust),
    unshieldedKeystore: createKeystore({ kind: "schnorr", secret: seeds.unshielded }, networkId),
  };
}

export type WalletContext = Awaited<ReturnType<typeof createWallet>>;

/**
 * On a public network, finds where the DUST history reaches ledger v9 and has a new wallet's DUST
 * sync start there (see dust-timeline.ts). A new wallet owns no DUST from before, so nothing is
 * lost; on Preprod it skips 1.86 million of 2.12 million events. If the search fails, the wallet
 * syncs the whole history, as before.
 */
async function withDustTimelineStart<
  T extends { forks: { v9: bigint }; indexerClientConnection: { indexerWsUrl: string } },
>(config: T): Promise<T> {
  if (!network.isPublic) return config;
  try {
    const start = await findDustTimelineStart(
      config.indexerClientConnection.indexerWsUrl,
      config.forks.v9,
    );
    if (!start) return config;
    console.log(
      `New wallet: its DUST sync starts after event ${start.cursor}, where ledger v9 begins.`,
    );
    const answer = Option.some({
      cursor: start.cursor,
      version: ProtocolVersion.ProtocolVersion(start.version),
    });
    const withProbe = { ...config, dustTimelineStartProbe: async () => answer };
    return withProbe;
  } catch (err) {
    console.warn(
      `Could not find where ledger v9 begins (${(err as Error).message}); syncing all DUST history.`,
    );
    return config;
  }
}

/**
 * Restores one wallet from its saved snapshot, or starts it fresh when there is none or it can't
 * be read (a snapshot from an older wallet SDK, for example).
 */
async function restoreOr<T>(
  name: string,
  snapshot: string | undefined,
  restore: (snapshot: string) => T,
  fresh: () => Promise<T>,
): Promise<T> {
  if (snapshot !== undefined) {
    try {
      return restore(snapshot);
    } catch (err) {
      console.warn(
        `Could not restore the ${name} wallet (${(err as Error).message}); syncing it from the start.`,
      );
    }
  }
  return fresh();
}

/**
 * Builds and starts a wallet on the chosen network. Call `waitForSyncedState()` before using it,
 * and `close()` when done: it saves the state one last time and stops the wallet.
 *
 * On a public network it resumes from the state the last run saved (see wallet-state.ts) and
 * keeps saving it while it runs, so only the first sync of a wallet replays the whole chain.
 */
export async function createWallet(seed: string) {
  const keys = deriveKeys(seed);
  const { seeds, unshieldedKeystore } = keys;
  const keepState = walletStateEnabled(network.isPublic);
  const stateFile = walletStateFile(seed, network.networkId);
  const saved = keepState ? loadWalletState(stateFile, network.networkId) : undefined;
  if (saved) console.log(`Resuming the wallet's sync from ${stateFile} (saved ${saved.savedAt}).`);

  const wallet = await WalletFacade.init({
    configuration: {
      networkId: network.networkId,
      indexerClientConnection: {
        indexerHttpUrl: network.indexer,
        indexerWsUrl: network.indexerWS,
      },
      provingServerUrl: new URL(network.proofServer),
      relayURL: new URL(network.node),
      txHistoryStorage: new NoOpTransactionHistoryStorage(),
      costParameters: { additionalFeeOverhead: 300_000_000_000_000n, feeBlocksMargin: 5 },
      // Apply chain events in large batches: with the SDK's default of 10 per batch, a public
      // network's DUST history is applied at about 9 events a second, while Blockfrost delivers
      // about 4,700 a second (Preprod, November 2026).
      batchUpdates: { size: 1000, timeout: 50, spacing: 0 },
    },
    shielded: async (config) =>
      restoreOr(
        "shielded",
        saved?.shielded,
        (s) => ShieldedWallet(config).restore(s),
        () => ShieldedWallet(config).startWithSeed(seeds.shielded),
      ),
    unshielded: async (config) =>
      restoreOr(
        "unshielded",
        saved?.unshielded,
        (s) => UnshieldedWallet(config).restore(s),
        () =>
          UnshieldedWallet(config).startWithPublicKey(PublicKey.fromKeyStore(unshieldedKeystore)),
      ),
    dust: async (config) =>
      restoreOr(
        "dust",
        saved?.dust,
        (s) => DustWallet(config).restore(s),
        async () => DustWallet(await withDustTimelineStart(config)).startWithSeed(seeds.dust),
      ),
  });
  await wallet.start(seeds);

  const saver = keepState ? walletStateSaver(wallet, stateFile, network.networkId) : undefined;
  // Save as soon as the wallet has caught up, so a long run after it doesn't risk the sync.
  const firstSync = saver
    ? wallet
        .state()
        .pipe(
          Rx.filter((s) => s.isSynced),
          Rx.take(1),
        )
        .subscribe(() => void saver.saveNow())
    : undefined;

  /** Saves the wallet's state one last time and stops it. */
  const close = async (): Promise<void> => {
    firstSync?.unsubscribe();
    saver?.stop();
    await saver?.saveNow();
    await wallet.stop();
  };
  return { wallet, close, ...keys };
}

/** A proven transaction that still needs a wallet to pay its fee, as the proof provider returns it. */
export type ProvenTransaction = ledger.Transaction<
  ledger.SignatureEnabled,
  ledger.Proof,
  ledger.PreBinding
>;

/** The protocol version the wallet is on: the SDK stamps every transaction it takes with one. */
async function protocolVersion(ctx: WalletContext) {
  return (await Rx.firstValueFrom(ctx.wallet.state())).activeProtocolVersion;
}

/**
 * Pays the fee of a proven transaction from the wallet's DUST, signs it and binds it: the result
 * (as bytes) is ready to submit. The wallet SDK takes and returns handles that carry the protocol
 * version they were built for, so the transaction is sealed in one on the way in.
 */
export async function balanceProven(
  ctx: WalletContext,
  tx: ProvenTransaction,
  ttl: Date,
): Promise<Uint8Array> {
  const handle = WalletTransaction.adopt("Unbound", tx, await protocolVersion(ctx));
  const recipe = await ctx.wallet.balanceUnboundTransaction(handle, { ttl });
  const signed = await ctx.wallet.signRecipe(recipe, (data) =>
    ctx.unshieldedKeystore.signDataAsync(data),
  );
  return (await ctx.wallet.finalizeRecipe(signed)).serialize();
}

/** Submits a transaction `balanceProven` returned; returns its ID. */
export async function submitBalanced(ctx: WalletContext, bytes: Uint8Array): Promise<string> {
  const tx = ledger.Transaction.deserialize<ledger.SignatureEnabled, ledger.Proof, ledger.Binding>(
    "signature",
    "proof",
    "binding",
    bytes,
  );
  return ctx.wallet.submitTransaction(
    WalletTransaction.adopt("Finalized", tx, await protocolVersion(ctx)),
  );
}

/** Registers the wallet's NIGHT for DUST generation (DUST pays fees) and waits for DUST. */
export async function ensureDust(
  ctx: WalletContext,
  // DUST accrues over time from registered NIGHT; on a public network the first fee can take longer.
  timeoutMs = (network.isPublic ? 30 : 5) * 60_000,
): Promise<void> {
  const synced = () => Rx.firstValueFrom(ctx.wallet.state().pipe(Rx.filter((s) => s.isSynced)));
  const state = await synced();
  const unregistered = state.unshielded.availableCoins.filter(
    (c) => !c.meta?.registeredForDustGeneration,
  );
  if (unregistered.length > 0) {
    // The signing callback already signs every input; signing the recipe again is rejected.
    const register = () =>
      ctx.wallet.registerNightUtxosForDustGeneration(
        unregistered,
        ctx.unshieldedKeystore.getPublicKey(),
        (payload) => ctx.unshieldedKeystore.signDataAsync(payload),
      );
    // A first registration pays its own fee from the DUST its NIGHT has generated so far. Freshly
    // funded NIGHT may not have generated enough yet: wait until it has, then register.
    const recipe = await register().catch(async (err: unknown) => {
      if (!isInsufficientDustForFeeError(err) || err.estimate._tag !== "Reachable") throw err;
      const waitMs = Number(err.estimate.seconds) * 1000 + 60_000;
      console.log(
        `The NIGHT hasn't generated enough DUST to pay for its registration yet; ` +
          `waiting about ${Math.ceil(waitMs / 60_000)} minutes.`,
      );
      await ctx.wallet.waitForGeneratedDust(unregistered, err.fee, { timeoutMs: waitMs });
      return register();
    });
    await ctx.wallet.submitTransaction(await ctx.wallet.finalizeRecipe(recipe));
  }
  if (state.dust.balance(new Date()) === 0n) {
    await Rx.firstValueFrom(
      ctx.wallet.state().pipe(
        Rx.filter((s) => s.isSynced && s.dust.balance(new Date()) > 0n),
        Rx.timeout({ first: timeoutMs }),
      ),
    );
  }
}

/** Logs how far each part of the wallet has synced, every `everyMs`, until unsubscribed. */
export function logSyncProgress(ctx: WalletContext, everyMs = 30_000): Rx.Subscription {
  return ctx.wallet
    .state()
    .pipe(Rx.throttleTime(everyMs))
    .subscribe((s) => {
      const z = s.shielded.progress;
      const d = s.dust.progress;
      const u = s.unshielded.progress;
      console.log(
        `  sync: shielded ${z.appliedIndex}/${z.highestIndex}, dust ${d.appliedIndex}/${d.highestIndex}, ` +
          `unshielded ${u.appliedId}/${u.highestTransactionId}${z.isConnected ? "" : " (disconnected)"}`,
      );
    });
}
