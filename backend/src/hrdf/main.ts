/**
 * Starts HRDF's service for the production page (service.ts).
 *
 *   CONTRACT_ADDRESS=… npm run hrdf --workspace backend
 *
 * HRDF_PORT          port to listen on (default 8790), on 127.0.0.1 unless HRDF_HOST is set
 * HRDF_ORIGINS       the page's origins allowed to call it, comma separated (required off the devnet)
 * CONTRACT_ADDRESS   the contract it serves
 * MIDNIGHT_NETWORK   as for the demo (default: the local devnet)
 * HRDF_DAILY_LIMIT   how many patients' transactions it pays for per day, UTC (default 200)
 * HRDF_LIMIT_FILE    where to keep today's count, so a restart doesn't start the day over
 *                    (default: hrdf-limit.json in the working directory)
 * WALLET_PHRASE_FILE, WALLET_PHRASE or WALLET_SEED
 *                    HRDF's funded wallet, which pays patients' fees. On the local devnet it
 *                    defaults to the devnet's second pre-funded wallet, so it never spends the same
 *                    DUST as the genesis wallet the tests' stand-in uses.
 */
import { WebSocket } from "ws";
import { network, walletConfigured, walletSeed } from "../midnight/network.js";
import {
  balanceProven,
  createWallet,
  ensureDust,
  submitBalanced,
  type WalletContext,
} from "../midnight/wallet.js";
import { DailyLimit, fileStore } from "./limit.js";
import { runWithWalletRecovery } from "./recovery.js";
import { createFeeService } from "./service.js";

// The wallet SDK syncs over WebSockets and expects the browser global.
Object.assign(globalThis, { WebSocket });

/** LOCAL DEVNET ONLY: the `dev` preset's second pre-funded wallet. */
const DEVNET_HRDF_SEED = "0000000000000000000000000000000000000000000000000000000000000002";

const contract = process.env.CONTRACT_ADDRESS?.trim().toLowerCase() ?? "";
if (!/^[0-9a-f]{64}$/.test(contract)) throw new Error("set CONTRACT_ADDRESS to the contract");
const port = Number(process.env.HRDF_PORT ?? 8790);
const host = process.env.HRDF_HOST ?? "127.0.0.1";
const originList = (process.env.HRDF_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => s !== "");
if (network.isPublic && originList.length === 0) {
  throw new Error(`On ${network.networkId}, set HRDF_ORIGINS to the page's origin`);
}
const origins = originList.length > 0 ? originList : "*";

const perDay = Number(process.env.HRDF_DAILY_LIMIT ?? 200);
const limit = new DailyLimit(
  perDay,
  () => new Date(),
  fileStore(process.env.HRDF_LIMIT_FILE ?? "hrdf-limit.json"),
);

const seed = network.isPublic || walletConfigured() ? walletSeed() : DEVNET_HRDF_SEED;
console.log(`HRDF service on ${network.networkId}, for ${contract}. Syncing HRDF's wallet…`);
let ctx: WalletContext = await createWallet(seed);
await ensureDust(ctx);

const logLine = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

async function reconnectWallet(): Promise<WalletContext> {
  try {
    await ctx.close();
  } catch {
    // Closing a disconnected wallet may fail; continue creating a fresh synced instance.
  }
  const fresh = await createWallet(seed);
  await ensureDust(fresh);
  ctx = fresh;
  logLine("HRDF's wallet resynced");
  return fresh;
}

const server = createFeeService({
  networkId: network.networkId,
  contract,
  indexer: network.indexer,
  proofServer: network.proofServer,
  origins,
  limit,
  log: logLine,
  pay: (tx) =>
    runWithWalletRecovery({
      getCtx: () => ctx,
      reconnect: reconnectWallet,
      log: logLine,
      step: async (active) =>
        submitBalanced(active, await balanceProven(active, tx, new Date(Date.now() + 30 * 60_000))),
    }),
});
server.listen(port, host, () =>
  console.log(
    `HRDF service ready on http://${host}:${port}: pays up to ${perDay} transactions a day, ${limit.remaining()} left today`,
  ),
);

const stop = () => {
  server.close();
  void ctx.close().finally(() => process.exit(0));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
