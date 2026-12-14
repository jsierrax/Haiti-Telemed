import { describe, expect, it } from "vitest";
import { GENESIS_SEED } from "../midnight/network.js";
import { StandinWallet } from "./wallet.js";

describe("stand-in wallet, offline", () => {
  it("connects and gives its configuration and addresses", async () => {
    const w = await StandinWallet.create({ seed: GENESIS_SEED });
    expect(await w.handle("connect", ["undeployed"])).toEqual({ ok: true, value: null });
    const config = await w.handle("getConfiguration", []);
    expect(config).toMatchObject({ ok: true, value: { networkId: "undeployed" } });
    const shielded = (await w.handle("getShieldedAddresses", [])) as {
      value: Record<string, string>;
    };
    expect(shielded.value.shieldedAddress).toMatch(/^mn_shield-addr_undeployed1/);
    expect(shielded.value.shieldedCoinPublicKey).toMatch(/^[0-9a-f]{64}$/);
    const unshielded = (await w.handle("getUnshieldedAddress", [])) as {
      value: Record<string, string>;
    };
    expect(unshielded.value.unshieldedAddress).toMatch(/^mn_addr_undeployed1/);
    const dust = (await w.handle("getDustAddress", [])) as { value: Record<string, string> };
    expect(dust.value.dustAddress).toMatch(/^mn_dust_undeployed1/);
  });

  it("refuses calls before connecting, and declines when told to", async () => {
    const w = await StandinWallet.create({ seed: GENESIS_SEED });
    expect(await w.handle("getConfiguration", [])).toEqual({
      ok: false,
      error: { code: "Disconnected", reason: "not connected" },
    });
    w.declineNext = true;
    expect(await w.handle("connect", ["undeployed"])).toMatchObject({
      ok: false,
      error: { code: "Rejected" },
    });
    expect(await w.handle("connect", ["undeployed"])).toEqual({ ok: true, value: null });
  });

  it("can't pay offline, and rejects unknown calls", async () => {
    const w = await StandinWallet.create({ seed: GENESIS_SEED });
    await w.handle("connect", ["undeployed"]);
    expect(await w.handle("submitTransaction", ["00"])).toMatchObject({
      ok: false,
      error: { code: "InternalError" },
    });
    expect(await w.handle("makeTransfer", [])).toMatchObject({
      ok: false,
      error: { code: "InvalidRequest" },
    });
  });

  it("says which network it is on", async () => {
    const w = await StandinWallet.create({ seed: GENESIS_SEED, networkId: "preview" });
    await w.handle("connect", ["undeployed"]);
    expect(await w.handle("getConfiguration", [])).toMatchObject({
      value: { networkId: "preview" },
    });
    const u = (await w.handle("getUnshieldedAddress", [])) as { value: Record<string, string> };
    expect(u.value.unshieldedAddress).toMatch(/^mn_addr_preview1/);
  });
});
