import type { Page } from "@playwright/test";
import { GENESIS_SEED } from "../../backend/src/midnight/network.ts";
import {
  type StandinOptions,
  StandinWallet,
  standinPageScript,
} from "../../backend/src/standin/wallet.ts";

const BINDING = "__telesphorosStandin";

/**
 * Puts the stand-in wallet (backend/src/standin/wallet.ts) in the page as `window.midnight.standin`,
 * before the page loads, as a wallet extension would.
 */
export async function installStandin(
  page: Page,
  options: Partial<StandinOptions> & { apiVersion?: string; wallet?: StandinWallet } = {},
): Promise<StandinWallet> {
  // One live wallet can serve several pages: two syncing the same seed would spend the same DUST.
  const wallet = options.wallet ?? (await StandinWallet.create({ seed: GENESIS_SEED, ...options }));
  await page.exposeBinding(BINDING, (_source, method: string, args: unknown[]) =>
    wallet.handle(method, args),
  );
  await page.addInitScript(standinPageScript(BINDING, options.apiVersion));
  return wallet;
}
