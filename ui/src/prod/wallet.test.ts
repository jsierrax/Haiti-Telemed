import { afterEach, describe, expect, it, vi } from "vitest";
import { connectWallet, toWalletError, WalletError, wallets } from "./wallet";

const config = {
  indexerUri: "http://127.0.0.1:8088/api/v4/graphql",
  indexerWsUri: "ws://127.0.0.1:8088/api/v4/graphql/ws",
  substrateNodeUri: "ws://127.0.0.1:9944",
  networkId: "undeployed",
};

function fakeWallet(overrides: Record<string, unknown> = {}) {
  const api = {
    getConfiguration: vi.fn(async () => config),
    getShieldedAddresses: async () => ({
      shieldedAddress: "mn_shield-addr_undeployed1x",
      shieldedCoinPublicKey: "aa",
      shieldedEncryptionPublicKey: "bb",
    }),
    getUnshieldedAddress: async () => ({ unshieldedAddress: "mn_addr_undeployed1y" }),
    getDustAddress: async () => ({ dustAddress: "mn_dust_undeployed1z" }),
  };
  return {
    rdns: "test.wallet",
    name: "Test wallet",
    icon: "",
    apiVersion: "4.0.1",
    connect: vi.fn(async () => api),
    api,
    ...overrides,
  };
}

const install = (w: unknown) => {
  (globalThis as { midnight?: unknown }).midnight = { test: w };
};

afterEach(() => {
  delete (globalThis as { midnight?: unknown }).midnight;
});

describe("wallet connection", () => {
  it("finds no wallet when none is installed", () => {
    expect(wallets()).toEqual([]);
  });

  it("lists the injected wallets, skipping anything that can't connect", () => {
    (globalThis as { midnight?: unknown }).midnight = { test: fakeWallet(), junk: { name: "x" } };
    expect(wallets()).toEqual([{ key: "test", name: "Test wallet", apiVersion: "4.0.1" }]);
  });

  it("connects on the page's network and reads the addresses", async () => {
    const w = fakeWallet();
    install(w);
    const c = await connectWallet("test", "undeployed");
    expect(w.connect).toHaveBeenCalledWith("undeployed");
    expect(c.config).toEqual(config);
    expect(c.addresses).toEqual({
      shielded: "mn_shield-addr_undeployed1x",
      coinPublicKey: "aa",
      encryptionPublicKey: "bb",
      unshielded: "mn_addr_undeployed1y",
      dust: "mn_dust_undeployed1z",
    });
  });

  it("refuses a wallet on another network", async () => {
    const w = fakeWallet();
    w.api.getConfiguration.mockResolvedValue({ ...config, networkId: "preview" });
    install(w);
    await expect(connectWallet("test", "undeployed")).rejects.toEqual(
      new WalletError("wrong network", "preview"),
    );
  });

  it("refuses a wallet with another DApp Connector version", async () => {
    install(fakeWallet({ apiVersion: "3.0.0" }));
    await expect(connectWallet("test", "undeployed")).rejects.toMatchObject({
      problem: "unsupported",
    });
  });

  it("says when the person declines", async () => {
    const w = fakeWallet();
    w.connect.mockRejectedValue(
      Object.assign(new Error("no"), {
        type: "DAppConnectorAPIError",
        code: "Rejected",
        reason: "User declined",
      }),
    );
    install(w);
    await expect(connectWallet("test", "undeployed")).rejects.toEqual(
      new WalletError("rejected", "User declined"),
    );
  });

  it("says when there is no such wallet", async () => {
    await expect(connectWallet("test", "undeployed")).rejects.toMatchObject({ problem: "none" });
  });

  it("maps the connector's errors", () => {
    const api = (code: string) => ({ type: "DAppConnectorAPIError", code, reason: "r" });
    expect(toWalletError(api("PermissionRejected")).problem).toBe("rejected");
    expect(toWalletError(api("Disconnected")).problem).toBe("disconnected");
    expect(toWalletError(api("InternalError")).problem).toBe("failed");
    expect(toWalletError(new Error("boom"))).toEqual(new WalletError("failed", "boom"));
  });
});
