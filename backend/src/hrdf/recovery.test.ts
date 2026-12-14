import { describe, expect, it, vi } from "vitest";
import { isDustShortfall, isReconnectableError, runWithWalletRecovery } from "./recovery.js";

describe("HRDF wallet recovery", () => {
  it("classifies DUST shortfalls vs stale WebSocket / DUST-tree errors", () => {
    expect(isDustShortfall(new Error("Not enough Dust to pay fee"))).toBe(true);
    expect(isReconnectableError(new Error("Not enough Dust to pay fee"))).toBe(false);

    expect(
      isReconnectableError(
        new Error("No Dust spend can be dated yet: block 3835964 reports commitment abc"),
      ),
    ).toBe(true);
    expect(isReconnectableError(new Error("RPC-CORE: chain(): WebSocket is not connected"))).toBe(
      true,
    );
    expect(
      isReconnectableError(
        new Error("submit failed", { cause: new Error("disconnected from wss://rpc") }),
      ),
    ).toBe(true);
    expect(isReconnectableError(new Error("contract refused transaction"))).toBe(false);
  });

  it("reconnects and retries once when the wallet hits a stale DUST tree or dropped WebSocket", async () => {
    let ctx = { id: 1 };
    const logs: string[] = [];
    const reconnect = vi.fn(async () => {
      ctx = { id: 2 };
      return ctx;
    });
    const step = vi.fn(async (c: { id: number }) => {
      if (c.id === 1) throw new Error("No Dust spend can be dated yet: stale commitment");
      return "tx-ok-123";
    });

    const result = await runWithWalletRecovery({
      getCtx: () => ctx,
      reconnect,
      step,
      log: (line) => logs.push(line),
      dustDelayMs: 0,
    });

    expect(result).toBe("tx-ok-123");
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(step).toHaveBeenCalledTimes(2);
    expect(logs[0]).toContain("resyncing HRDF's wallet");
  });

  it("does not reconnect on non-network errors, and does not loop endlessly if reconnect still fails", async () => {
    const reconnect = vi.fn(async () => ({ id: 2 }));
    await expect(
      runWithWalletRecovery({
        getCtx: () => ({ id: 1 }),
        reconnect,
        step: async () => {
          throw new Error("contract assertion failed");
        },
        dustDelayMs: 0,
      }),
    ).rejects.toThrow("contract assertion failed");
    expect(reconnect).not.toHaveBeenCalled();

    await expect(
      runWithWalletRecovery({
        getCtx: () => ({ id: 1 }),
        reconnect,
        step: async () => {
          throw new Error("WebSocket is not connected");
        },
        dustDelayMs: 0,
      }),
    ).rejects.toThrow("WebSocket is not connected");
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it("retries transient DUST shortfalls without reconnecting the wallet", async () => {
    const reconnect = vi.fn(async () => ({ id: 2 }));
    let calls = 0;
    const result = await runWithWalletRecovery({
      getCtx: () => ({ id: 1 }),
      reconnect,
      step: async () => {
        calls += 1;
        if (calls < 3) throw new Error("Not enough Dust");
        return "tx-dust-ready";
      },
      dustAttempts: 4,
      dustDelayMs: 0,
    });
    expect(result).toBe("tx-dust-ready");
    expect(calls).toBe(3);
    expect(reconnect).not.toHaveBeenCalled();
  });
});
