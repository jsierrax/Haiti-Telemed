/**
 * Syncs the wallet that pays the demo's fees and prints its address and balances, so it can be
 * funded from the faucet before the first run on a public network.
 *
 *   MIDNIGHT_NETWORK=preprod BLOCKFROST_PROJECT_ID=… WALLET_PHRASE_FILE=~/.telesphoros/wallet-….txt \
 *     npm run wallet --workspace backend
 *
 * The first sync of a wallet on a public network is slow: about an hour on Preprod on 2026-11-27.
 * Progress is logged every 30 seconds and saved every minute (~/.telesphoros/wallet-state-…), so an
 * interrupted sync resumes, and later runs only catch up on new blocks (10 seconds that day).
 */
import { WebSocket } from "ws";
import { network, walletSeed } from "./midnight/network.js";
import { createWallet, logSyncProgress } from "./midnight/wallet.js";

// The wallet SDK syncs over WebSockets and expects the browser global.
Object.assign(globalThis, { WebSocket });

console.log(`Network: ${network.networkId}. Syncing the fee wallet…`);
const ctx = await createWallet(walletSeed());
const progress = logSyncProgress(ctx);
try {
  const state = await ctx.wallet.waitForSyncedState();
  const night = Object.values(state.unshielded.balances).reduce((a, b) => a + b, 0n);
  const registered = state.unshielded.availableCoins.filter(
    (c) => c.meta?.registeredForDustGeneration,
  ).length;
  console.log(`\nAddress to fund: ${ctx.unshieldedKeystore.getBech32Address().toString()}`);
  console.log(`NIGHT (smallest unit): ${night}`);
  console.log(`DUST: ${state.dust.balance(new Date())}`);
  console.log(
    `NIGHT coins registered for DUST: ${registered} of ${state.unshielded.availableCoins.length}`,
  );
  if (night === 0n && network.isPublic) {
    console.log(
      "\nNo NIGHT yet. Paste the address into the faucet (see doc/PREPROD.md), then run this again.",
    );
  } else if (registered === 0 && night > 0n) {
    console.log(
      "\nThe first demo run registers this NIGHT for DUST generation; DUST then accrues over time.",
    );
  }
} finally {
  progress.unsubscribe();
  await ctx.close();
}
process.exit(0);
