/*
  The person's Midnight wallet, through the DApp Connector (@midnightntwrk/dapp-connector-api 4).
  A wallet extension such as Lace puts itself in `window.midnight`; the page asks it for a
  connection on the network it was built for. The wallet shows its own approval prompt, and once
  connected gives the page its addresses and the network's addresses (indexer, node), and can
  balance, pay and submit transactions.

  The administrator, the clinics and the researcher connect one. A patient needs none, unless they
  choose to pay their own fees.
*/
import type { Configuration, ConnectedAPI, InitialAPI } from "@midnightntwrk/dapp-connector-api";

/** The DApp Connector versions this page was written for. */
const SUPPORTED_API = /^4\./;

export type WalletProblem =
  | "none"
  | "unsupported"
  | "rejected"
  | "wrong network"
  | "disconnected"
  | "failed";

/** Why connecting failed, in a form the page can translate. `detail` is the wallet's own words. */
export class WalletError extends Error {
  constructor(
    readonly problem: WalletProblem,
    readonly detail = "",
  ) {
    super(detail ? `${problem}: ${detail}` : problem);
    this.name = "WalletError";
  }
}

export type WalletInfo = {
  readonly key: string;
  readonly name: string;
  readonly apiVersion: string;
};

export type Addresses = {
  readonly shielded: string;
  readonly coinPublicKey: string;
  readonly encryptionPublicKey: string;
  readonly unshielded: string;
  readonly dust: string;
};

export type Connection = {
  readonly wallet: WalletInfo;
  readonly api: ConnectedAPI;
  /** From the wallet: the indexer and node of the network it is connected to. */
  readonly config: Configuration;
  readonly addresses: Addresses;
};

type Injected = Record<string, InitialAPI | undefined>;

/** The wallets that have put themselves in the page. */
export function wallets(): WalletInfo[] {
  const injected = (globalThis as { midnight?: Injected }).midnight;
  if (!injected) return [];
  return Object.entries(injected)
    .filter(([, w]) => typeof w?.connect === "function")
    .map(([key, w]) => ({
      key,
      name: String(w?.name ?? key),
      apiVersion: String(w?.apiVersion ?? ""),
    }));
}

/** The DApp Connector's errors carry a code; anything else is a failure in the wallet. */
export function toWalletError(err: unknown): WalletError {
  if (err instanceof WalletError) return err;
  const e = err as { type?: unknown; code?: unknown; reason?: unknown; message?: unknown } | null;
  const detail =
    typeof e?.reason === "string"
      ? e.reason
      : typeof e?.message === "string"
        ? e.message
        : String(err);
  if (e?.type === "DAppConnectorAPIError") {
    if (e.code === "Rejected" || e.code === "PermissionRejected")
      return new WalletError("rejected", detail);
    if (e.code === "Disconnected") return new WalletError("disconnected", detail);
  }
  return new WalletError("failed", detail);
}

/**
 * Connects the wallet named `key` on `networkId`, and reads its addresses. Refuses a wallet on
 * another network: the page would read and write a different ledger from the one it was built for.
 */
export async function connectWallet(key: string, networkId: string): Promise<Connection> {
  const injected = (globalThis as { midnight?: Injected }).midnight?.[key];
  if (!injected || typeof injected.connect !== "function") throw new WalletError("none");
  const info: WalletInfo = {
    key,
    name: String(injected.name ?? key),
    apiVersion: String(injected.apiVersion ?? ""),
  };
  if (!SUPPORTED_API.test(info.apiVersion)) throw new WalletError("unsupported", info.apiVersion);
  try {
    const api = await injected.connect(networkId);
    const config = await api.getConfiguration();
    if (config.networkId !== networkId) throw new WalletError("wrong network", config.networkId);
    const [shielded, unshielded, dust] = await Promise.all([
      api.getShieldedAddresses(),
      api.getUnshieldedAddress(),
      api.getDustAddress(),
    ]);
    return {
      wallet: info,
      api,
      config,
      addresses: {
        shielded: shielded.shieldedAddress,
        coinPublicKey: shielded.shieldedCoinPublicKey,
        encryptionPublicKey: shielded.shieldedEncryptionPublicKey,
        unshielded: unshielded.unshieldedAddress,
        dust: dust.dustAddress,
      },
    };
  } catch (err) {
    throw toWalletError(err);
  }
}

/*
  The page's one connection, shared by every party's page, for useSyncExternalStore. The DApp
  Connector has no call to end a connection: forgetting it here stops the page using it, and the
  person removes the site in their wallet to revoke its access for good.
*/
let current: Connection | null = null;
const listeners = new Set<() => void>();

export const currentConnection = (): Connection | null => current;

export function setConnection(connection: Connection | null): void {
  current = connection;
  for (const f of listeners) f();
}

export function subscribeConnection(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/**
 * Calls `f` when a wallet may have appeared: shortly after load, as an extension that has only just
 * started puts itself in the page after it has been drawn, and when the tab regains focus.
 */
export function subscribeWallets(f: () => void): () => void {
  const timers = [300, 1000, 3000].map((ms) => setTimeout(f, ms));
  window.addEventListener("focus", f);
  return () => {
    for (const t of timers) clearTimeout(t);
    window.removeEventListener("focus", f);
  };
}

/** The wallets' keys and versions as one string, so useSyncExternalStore sees a stable value. */
export const walletsSnapshot = (): string =>
  wallets()
    .map((w) => `${w.key}\u0000${w.name}\u0000${w.apiVersion}`)
    .join("\u0001");

/*
  The wallet picked last, so a browser with several wallets (1AM, Lace, GeroWallet…) offers the same
  one next time, in the panel and in the header. Only the wallet's key is kept, never an address.
*/
const PICK_KEY = "telesphoros.wallet";

/** The wallet to offer first: the one picked last if it is still in the page, else the first. */
export function pickedWallet(found: readonly WalletInfo[] = wallets()): WalletInfo | undefined {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(PICK_KEY);
  } catch {
    // Storage blocked: offer the first wallet.
  }
  return found.find((w) => w.key === saved) ?? found[0];
}

export function pickWallet(key: string): void {
  try {
    localStorage.setItem(PICK_KEY, key);
  } catch {
    // Storage blocked: the pick lasts for this page only.
  }
}
