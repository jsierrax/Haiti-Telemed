/**
 * Builds the executor for the chosen network: the local simulator, or a Midnight network (local
 * devnet by default, or Preprod with MIDNIGHT_NETWORK=preprod). Checks every service before
 * starting, so a missing proof server or a stopped devnet gives a clear message.
 */
import { existsSync } from "node:fs";
import { connect as tcpConnect } from "node:net";
import { join } from "node:path";
import type { Executor } from "./executor.js";
import { SimulatorExecutor } from "./simulator-executor.js";

export const ASSETS = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "contract",
  "src",
  "managed",
  "telesphoros",
);

/** Resolves when `url`'s host accepts a TCP connection, or fails with `hint`. */
function reachable(url: string, name: string, hint: string): Promise<void> {
  const { hostname, port, protocol } = new URL(url);
  const p = Number(port || (protocol === "https:" || protocol === "wss:" ? 443 : 80));
  return new Promise((resolve, reject) => {
    const socket = tcpConnect({ host: hostname, port: p, timeout: 5000 });
    const fail = () => {
      socket.destroy();
      reject(new Error(`${name} is not reachable at ${hostname}:${p}. ${hint}`));
    };
    socket.once("connect", () => {
      socket.end();
      resolve();
    });
    socket.once("timeout", fail);
    socket.once("error", fail);
  });
}

export type Progress = (message: string) => void;

export async function createExecutor(simulate: boolean, progress: Progress): Promise<Executor> {
  if (simulate) return new SimulatorExecutor();

  // Imported here so MIDNIGHT_NETWORK, set by the CLI's --network flag, is read first.
  const { network, walletSeed } = await import("../midnight/network.js");
  const { createWallet, ensureDust } = await import("../midnight/wallet.js");
  const { MidnightExecutor } = await import("./midnight-executor.js");
  const { WebSocket } = await import("ws");
  // The wallet SDK syncs over WebSockets and expects the browser global.
  Object.assign(globalThis, { WebSocket });

  if (!existsSync(join(ASSETS, "keys"))) {
    throw new Error("No proving keys for the contract. Run: npm run compile:zk");
  }
  const devnetHint = network.isPublic
    ? "Check your internet connection and BLOCKFROST_PROJECT_ID."
    : "Start the local devnet: npm run devnet:up";
  await reachable(
    network.proofServer,
    "The proof server",
    network.isPublic
      ? "Run a local proof server: docker run -d -p 6300:6300 midnightntwrk/proof-server:9.0.2 'midnight-proof-server -v'"
      : "Start the local devnet: npm run devnet:up",
  );
  await reachable(network.node, "The Midnight node", devnetHint);
  await reachable(network.indexer, "The indexer", devnetHint);

  progress(`Network: ${network.networkId}. Syncing the wallet that pays every party's fees…`);
  const ctx = await createWallet(walletSeed());
  try {
    await ctx.wallet.waitForSyncedState();
    progress("Getting DUST for fees…");
    await ensureDust(ctx).catch((err: unknown) => {
      throw new Error(
        `The fee wallet has no DUST yet (${err instanceof Error ? err.message : err}). ` +
          (network.isPublic
            ? "Fund it with tNIGHT from the faucet and wait for DUST to accrue; see doc/PREPROD.md."
            : "On the local devnet the genesis wallet is funded: check the devnet is healthy."),
      );
    });
  } catch (err) {
    await ctx.close();
    throw err;
  }
  return new MidnightExecutor(network.networkId, ctx, ASSETS, `telesphoros-${network.networkId}`);
}
