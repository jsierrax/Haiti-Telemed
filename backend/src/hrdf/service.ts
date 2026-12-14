/**
 * HRDF's service for the production page (doc/PREPROD_UI.md), for patients who have no wallet:
 *
 *   POST /v1/pay      pays the fee for a patient's or approved researcher's proven transaction
 *                     with HRDF's wallet, and submits it. Only a single call to a sponsored
 *                     circuit on this contract.
 *   POST /v1/indexer  passes the page's one query, for this contract, on to the indexer. On
 *                     Preprod the indexer needs an access key that can't go in a public page.
 *   POST /check, /prove
 *                     HRDF's proving service: passed on to its proof server. It sees the private
 *                     inputs; the page says so before anyone chooses it.
 *   GET  /v1/status   the network and contract it serves, and whether it can pay.
 *
 * It pays for at most a daily number of transactions (limit.ts), then refuses politely until the
 * next day. It logs only what it paid or refused and why: never who sent a request, their
 * address or their origin.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { DailyLimit } from "./limit.js";
import { parseProven, refuseToPay, type UnboundTx } from "./refuse.js";

/** The page's one indexer query (ui/src/prod/chain/indexer.ts): nothing else is passed on. */
export const INDEXER_QUERY = `query ($address: HexEncoded!) {
  contractAction(address: $address) { state zswapState transaction { block { ledgerParameters protocolVersion } } }
}`;

export type FeeServiceOptions = {
  readonly networkId: string;
  readonly contract: string;
  readonly indexer: string;
  readonly proofServer: string;
  /** Balances, pays and submits; returns the transaction ID. Null when the service can't pay. */
  readonly pay: ((tx: UnboundTx) => Promise<string>) | null;
  /** How many transactions it pays for per day. Null: no limit (tests only). */
  readonly limit: DailyLimit | null;
  /** The page's origins allowed to call the service, or "*". */
  readonly origins: readonly string[] | "*";
  readonly fetchFn?: typeof fetch;
  readonly log?: (line: string) => void;
};

const LIMITS = { pay: 1 << 20, indexer: 16 << 10, prove: 64 << 20 };

class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Refused(413, "the request is too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

const json = (body: Buffer): Record<string, unknown> => {
  try {
    const v = JSON.parse(body.toString("utf8"));
    if (v && typeof v === "object") return v as Record<string, unknown>;
  } catch {}
  throw new Refused(400, "not JSON");
};

export function createFeeService(o: FeeServiceOptions): Server {
  const fetchFn = o.fetchFn ?? fetch;
  const log = o.log ?? (() => {});
  // One payment at a time: two at once would try to spend the same DUST.
  let queue: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(f: () => Promise<T>): Promise<T> => {
    const next = queue.then(f, f);
    queue = next.catch(() => {});
    return next;
  };

  const cors = (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    if (!origin) return;
    if (o.origins === "*" || o.origins.includes(origin)) {
      res.setHeader("access-control-allow-origin", o.origins === "*" ? "*" : origin);
      res.setHeader("vary", "origin");
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-expose-headers", "retry-after");
      res.setHeader("access-control-max-age", "600");
    }
  };

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  return createServer(async (req, res) => {
    cors(req, res);
    const path = (req.url ?? "/").split("?")[0];
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === "GET" && path === "/v1/status") {
        send(res, 200, {
          network: o.networkId,
          contract: o.contract,
          pays: o.pay !== null,
          remainingToday: o.limit ? o.limit.remaining() : null,
        });
        return;
      }
      if (req.method !== "POST") throw new Refused(404, "not found");

      if (path === "/v1/indexer") {
        const body = json(await readBody(req, LIMITS.indexer));
        const variables = body.variables as { address?: unknown } | undefined;
        if (body.query !== INDEXER_QUERY || variables?.address !== o.contract) {
          throw new Refused(403, "only this contract's state is served");
        }
        const upstream = await fetchFn(o.indexer, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: INDEXER_QUERY, variables: { address: o.contract } }),
        });
        res.writeHead(upstream.status, { "content-type": "application/json" });
        res.end(Buffer.from(await upstream.arrayBuffer()));
        return;
      }

      if (path === "/check" || path === "/prove") {
        const body = await readBody(req, LIMITS.prove);
        const upstream = await fetchFn(`${o.proofServer.replace(/\/$/, "")}${path}`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body,
        });
        res.writeHead(upstream.status, { "content-type": "application/octet-stream" });
        res.end(Buffer.from(await upstream.arrayBuffer()));
        return;
      }

      if (path === "/v1/pay") {
        if (!o.pay) throw new Refused(503, "this service doesn't pay fees");
        const body = json(await readBody(req, LIMITS.pay));
        const tx = typeof body.tx === "string" ? parseProven(body.tx) : null;
        if (!tx) throw new Refused(400, "not a proven transaction");
        const why = refuseToPay(tx, o.contract);
        if (why) {
          log(`refused to pay: ${why}`);
          throw new Refused(
            403,
            `HRDF pays only for a patient's or approved researcher's action on this contract, not ${why}`,
          );
        }
        if (o.limit && !o.limit.take()) {
          log("refused to pay: the daily limit is reached");
          throw new Refused(
            429,
            "HRDF has paid for all the transactions it can today: try again tomorrow, or choose another payer",
            { "retry-after": String(o.limit.secondsUntilTomorrow()) },
          );
        }
        const pay = o.pay;
        let txId: string;
        try {
          txId = await oneAtATime(() => pay(tx));
        } catch (err) {
          o.limit?.giveBack();
          throw err;
        }
        log(`paid ${txId}`);
        send(res, 200, { txId });
        return;
      }
      throw new Refused(404, "not found");
    } catch (err) {
      if (err instanceof Refused) {
        for (const [k, v] of Object.entries(err.headers)) res.setHeader(k, v);
        send(res, err.status, { error: err.message });
      } else {
        log(`failed: ${err instanceof Error ? err.message : String(err)}`);
        send(res, 502, { error: "the service couldn't complete the request" });
      }
    }
  });
}
