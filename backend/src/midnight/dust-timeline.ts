/**
 * Where a public network's DUST history reaches ledger v9, so a new wallet's DUST sync can start
 * there instead of replaying everything before it.
 *
 * Preprod started on an older ledger and crossed to ledger v9; when it crossed, it re-emitted every
 * DUST coin as ledger-v9 events. A new wallet owns no DUST from before that, so it can skip the
 * first 1.86 million of Preprod's 2.12 million DUST events (November 2026).
 *
 * The wallet SDK can do this search itself (`skipLedgerV8DustHistory`), but it gives each step 10
 * seconds and the whole search 30, while the other wallets are starting their own syncs on the same
 * connection; over Blockfrost it ran out of time and fell back, silently, to the full replay. So the
 * search runs here first, with more time and retries, and the wallet is handed the answer.
 */
import { WebSocket } from "ws";

/** The last DUST event before the boundary, and the protocol version of the first one after it. */
export type DustTimelineStart = { cursor: bigint; version: bigint };

type DustEvent = { id: number; maxId: number; protocolVersion: number };

/** Reads the first DUST event at or after `id` (the very first with `null`) from the indexer. */
function firstDustEventFrom(
  wsUrl: string,
  id: number | null,
  timeoutMs: number,
): Promise<DustEvent> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, "graphql-transport-ws");
    const done = (fn: () => void) => {
      clearTimeout(timer);
      ws.removeAllListeners();
      ws.on("error", () => {});
      ws.terminate();
      fn();
    };
    const timer = setTimeout(
      () => done(() => reject(new Error(`no answer for DUST event ${id} in ${timeoutMs} ms`))),
      timeoutMs,
    );
    ws.on("open", () => ws.send(JSON.stringify({ type: "connection_init" })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "connection_ack") {
        const query = `subscription { dustLedgerEvents(id: ${id ?? "null"}) { id maxId protocolVersion } }`;
        ws.send(JSON.stringify({ id: "1", type: "subscribe", payload: { query } }));
      } else if (msg.type === "next" && msg.payload?.data?.dustLedgerEvents) {
        const event = msg.payload.data.dustLedgerEvents as DustEvent;
        done(() => resolve(event));
      } else if (msg.type === "error" || msg.payload?.errors) {
        done(() => reject(new Error(JSON.stringify(msg.payload))));
      }
    });
    ws.on("error", (err) => done(() => reject(err)));
  });
}

async function withRetries<T>(step: () => Promise<T>, tries: number): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await step();
    } catch (err) {
      if (i >= tries) throw err;
    }
  }
}

/**
 * Finds where the DUST event timeline reaches `boundary` (the protocol version ledger v9 starts
 * at), by halving the range of event IDs. Returns nothing on a chain born on ledger v9 or one that
 * hasn't crossed yet. About 21 lookups on Preprod, 15 seconds over Blockfrost.
 */
export async function findDustTimelineStart(
  wsUrl: string,
  boundary: bigint,
  { timeoutMs = 20_000, tries = 3 } = {},
): Promise<DustTimelineStart | undefined> {
  const at = (id: number | null) =>
    withRetries(() => firstDustEventFrom(wsUrl, id, timeoutMs), tries);
  const first = await at(null);
  const last = await at(first.maxId);
  if (BigInt(first.protocolVersion) >= boundary || BigInt(last.protocolVersion) < boundary) {
    return undefined;
  }
  let low = first.id + 1;
  let high = last.id;
  let atHigh = last;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const probed = await at(middle);
    if (BigInt(probed.protocolVersion) >= boundary) {
      high = middle;
      atHigh = probed;
    } else {
      low = probed.id + 1;
    }
  }
  return { cursor: BigInt(low - 1), version: BigInt(atHigh.protocolVersion) };
}
