/*
  Where the page reads the ledger: through the indexer the person's wallet is connected to, or,
  for a patient without a wallet, through HRDF's service, which passes the page's one query on to
  the indexer (on Preprod the indexer needs an access key that can't be put in a public page).
*/
import type { Ledger } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import type { Settings } from "../settings";
import type { Connection } from "../wallet";
import { type IndexerSource, readLedger } from "./indexer";

/**
 * The indexer addresses to read from, in order: the wallet's first, with HRDF's proxy as a
 * fallback when this build has one (e.g. if a wallet's indexer refuses browser reads with HTTP
 * 401/410). Null when there is neither a wallet nor an HRDF service.
 */
export function readUrlOf(settings: Settings, connection: Connection | null): IndexerSource | null {
  const urls: string[] = [];
  if (connection?.config.indexerUri) urls.push(connection.config.indexerUri);
  if (settings.hrdfService) {
    const hrdf = `${settings.hrdfService}/v1/indexer`;
    if (!urls.includes(hrdf)) urls.push(hrdf);
  }
  const [first] = urls;
  if (!first) return null;
  return urls.length === 1 ? first : urls;
}

/** Reads the ledger until `ok` holds: an action has landed. Throws after `timeoutMs`. */
export async function waitForLedger(
  url: IndexerSource,
  contract: string,
  ok: (ledger: Ledger) => boolean,
  { timeoutMs = 180_000, everyMs = 2_000 } = {},
): Promise<Ledger> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const ledger = await readLedger(url, contract);
    if (ok(ledger)) return ledger;
    if (Date.now() > until) throw new Error("not on the ledger yet: check again later");
    await new Promise((r) => setTimeout(r, everyMs));
  }
}
