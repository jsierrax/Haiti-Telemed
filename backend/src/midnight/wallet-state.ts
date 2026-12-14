/**
 * Keeps a synced wallet's state on disk, so the next run resumes where the last one stopped.
 *
 * A first sync on a public network replays the whole chain: more than an hour on Preprod in
 * November 2026. Without a saved state every run (the wallet check, the deploy, HRDF's service)
 * starts again from the beginning.
 *
 * The file holds the three wallets' snapshots as the wallet SDK serializes them. They carry no
 * keys (the wallet is started from its seed after a restore), but they do list the wallet's coins,
 * so the file is written readable only by you, next to the wallet's phrase:
 * ~/.telesphoros/wallet-state-<network>-<id>.json, where <id> is a hash of the seed.
 *
 * On by default on public networks. WALLET_STATE=off turns it off; WALLET_STATE=on turns it on for
 * the local devnet too, whose chain is new after every reset, so a saved state would not match it.
 * WALLET_STATE_DIR names another folder.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** What one saved file holds: the network it was synced on and each wallet's snapshot. */
export type SavedWalletState = {
  version: 1;
  networkId: string;
  savedAt: string;
  shielded?: string;
  unshielded?: string;
  dust?: string;
};

/** The three wallets whose state is saved, as the wallet facade holds them. */
export type SerializableWallets = {
  shielded: { serializeState(): Promise<string> };
  unshielded: { serializeState(): Promise<string> };
  dust: { serializeState(): Promise<string> };
};

/** Whether wallet state is saved and restored on this network. */
export function walletStateEnabled(isPublic: boolean, env = process.env): boolean {
  const setting = env.WALLET_STATE?.trim().toLowerCase();
  if (setting === "off" || setting === "0" || setting === "false") return false;
  if (setting === "on" || setting === "1" || setting === "true") return true;
  return isPublic;
}

/** The file a wallet's state is kept in. The seed itself is never written: only a hash of it. */
export function walletStateFile(seed: string, networkId: string, env = process.env): string {
  const id = createHash("sha256")
    .update(`telesphoros-wallet-state:${seed}`)
    .digest("hex")
    .slice(0, 16);
  const dir = env.WALLET_STATE_DIR || join(homedir(), ".telesphoros");
  return join(dir, `wallet-state-${networkId}-${id}.json`);
}

/**
 * Reads a saved state. Returns nothing when there is none, and nothing (with a warning) when the
 * file can't be used: then the wallet syncs from the beginning, as it would without one.
 */
export function loadWalletState(file: string, networkId: string): SavedWalletState | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<SavedWalletState>;
    // A part may be missing: that wallet then syncs from the start and the others resume.
    const parts = [saved.shielded, saved.unshielded, saved.dust];
    const valid =
      saved.version === 1 &&
      parts.every((part) => part === undefined || typeof part === "string") &&
      parts.some((part) => part !== undefined);
    if (!valid) throw new Error("not a saved wallet state");
    if (saved.networkId !== networkId) {
      throw new Error(`saved on ${saved.networkId}, not ${networkId}`);
    }
    return saved as SavedWalletState;
  } catch (err) {
    console.warn(
      `Ignoring the saved wallet state in ${file} (${(err as Error).message}); syncing from the start.`,
    );
    return undefined;
  }
}

/** Writes the wallets' state: to a temporary file first, so a crash never leaves half a file. */
export async function saveWalletState(
  wallets: SerializableWallets,
  file: string,
  networkId: string,
): Promise<void> {
  const [shielded, unshielded, dust] = await Promise.all([
    wallets.shielded.serializeState(),
    wallets.unshielded.serializeState(),
    wallets.dust.serializeState(),
  ]);
  const saved: SavedWalletState = {
    version: 1,
    networkId,
    savedAt: new Date().toISOString(),
    shielded,
    unshielded,
    dust,
  };
  const dir = join(file, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/**
 * Saves the state every `everyMs` while the wallet runs, and once when `saveNow` is called.
 * Saves never overlap, and a failed save is reported without stopping the wallet.
 */
export function walletStateSaver(
  wallets: SerializableWallets,
  file: string,
  networkId: string,
  everyMs = 60_000,
) {
  let running: Promise<void> | undefined;
  const saveNow = async (): Promise<void> => {
    if (running) return running;
    running = saveWalletState(wallets, file, networkId)
      .catch((err: unknown) => {
        console.warn(`Could not save the wallet state to ${file}: ${(err as Error).message}`);
      })
      .finally(() => {
        running = undefined;
      });
    return running;
  };
  const timer = setInterval(() => void saveNow(), everyMs);
  timer.unref();
  return {
    saveNow,
    stop: () => clearInterval(timer),
  };
}
