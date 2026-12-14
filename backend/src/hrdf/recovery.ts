/**
 * Resilience helpers for HRDF's long-running fee-payment service (backend/src/hrdf/main.ts):
 * - Retries transient DUST projection shortfalls while the next block lands.
 * - Detects stale DUST Merkle trees or dropped RPC WebSockets (e.g. after upstream 1006 closures
 *   or host sleep) and transparently reconnects/resyncs HRDF's wallet before retrying once.
 */

const DUST_SHORTFALL = /Not enough Dust|Insufficient Funds|could not balance dust/i;
const RECONNECTABLE =
  /No Dust spend can be dated yet|WebSocket is not connected|Failed WS Request|disconnected from|Wallet\.Sync|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i;

export function errorText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; depth < 4 && cur !== undefined && cur !== null; depth++) {
    if (cur instanceof Error) {
      parts.push(cur.message);
      cur = cur.cause;
    } else if (typeof cur === "object") {
      parts.push(String(cur));
      cur = (cur as { cause?: unknown }).cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  return parts.join(" ");
}

export const isDustShortfall = (err: unknown): boolean => DUST_SHORTFALL.test(errorText(err));

export const isReconnectableError = (err: unknown): boolean => RECONNECTABLE.test(errorText(err));

async function retryOnDust<T>(
  step: () => Promise<T>,
  maxAttempts: number,
  delayMs: number,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step();
    } catch (err) {
      if (!isDustShortfall(err) || attempt >= maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export async function runWithWalletRecovery<Ctx, T>({
  getCtx,
  reconnect,
  step,
  log = () => {},
  dustAttempts = 12,
  dustDelayMs = 5000,
}: {
  getCtx: () => Ctx;
  reconnect: () => Promise<Ctx>;
  step: (ctx: Ctx) => Promise<T>;
  log?: (line: string) => void;
  dustAttempts?: number;
  dustDelayMs?: number;
}): Promise<T> {
  const execute = (ctx: Ctx) => retryOnDust(() => step(ctx), dustAttempts, dustDelayMs);
  try {
    return await execute(getCtx());
  } catch (err) {
    if (!isReconnectableError(err)) throw err;
    log("wallet connection or DUST state went stale; resyncing HRDF's wallet and retrying once");
    const fresh = await reconnect();
    return execute(fresh);
  }
}
