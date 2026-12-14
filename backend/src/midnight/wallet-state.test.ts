import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  loadWalletState,
  saveWalletState,
  walletStateEnabled,
  walletStateFile,
  walletStateSaver,
} from "./wallet-state.js";

const SEED = "00000000000000000000000000000000000000000000000000000000000000aa";

const wallets = (tag = "a") => ({
  shielded: { serializeState: async () => `shielded-${tag}` },
  unshielded: { serializeState: async () => `unshielded-${tag}` },
  dust: { serializeState: async () => `dust-${tag}` },
});

const tempDir = () => mkdtempSync(join(tmpdir(), "wallet-state-"));

describe("wallet state", () => {
  it("is kept on public networks by default, and can be turned on or off", () => {
    expect(walletStateEnabled(true, {})).toBe(true);
    expect(walletStateEnabled(false, {})).toBe(false);
    expect(walletStateEnabled(true, { WALLET_STATE: "off" })).toBe(false);
    expect(walletStateEnabled(false, { WALLET_STATE: "on" })).toBe(true);
  });

  it("names one file per wallet and network, without the seed in it", () => {
    const env = { WALLET_STATE_DIR: "/state" };
    const file = walletStateFile(SEED, "preprod", env);
    expect(file).toMatch(/^\/state\/wallet-state-preprod-[0-9a-f]{16}\.json$/);
    expect(file).not.toContain(SEED);
    expect(walletStateFile(SEED, "preprod", env)).toBe(file);
    expect(walletStateFile(SEED, "preview", env)).not.toBe(file);
    expect(walletStateFile(`${SEED.slice(0, -2)}bb`, "preprod", env)).not.toBe(file);
  });

  it("saves the three wallets readable only by you, and reads them back", async () => {
    const dir = tempDir();
    const file = join(dir, "sub", "state.json");
    await saveWalletState(wallets(), file, "preprod");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(dir, "sub"))).toEqual(["state.json"]);
    const saved = loadWalletState(file, "preprod");
    expect(saved).toMatchObject({
      version: 1,
      networkId: "preprod",
      shielded: "shielded-a",
      unshielded: "unshielded-a",
      dust: "dust-a",
    });
  });

  it("ignores no file, another network's file and a broken file", async () => {
    const dir = tempDir();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(loadWalletState(join(dir, "none.json"), "preprod")).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();

    const other = join(dir, "other.json");
    await saveWalletState(wallets(), other, "preview");
    expect(loadWalletState(other, "preprod")).toBeUndefined();

    const broken = join(dir, "broken.json");
    writeFileSync(broken, "{not json");
    expect(loadWalletState(broken, "preprod")).toBeUndefined();

    const partial = join(dir, "partial.json");
    writeFileSync(partial, JSON.stringify({ version: 1, networkId: "preprod", shielded: 42 }));
    expect(loadWalletState(partial, "preprod")).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it("reads a state with one part missing, so only that wallet starts over", async () => {
    const dir = tempDir();
    const file = join(dir, "state.json");
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        networkId: "preprod",
        savedAt: "x",
        shielded: "s",
        unshielded: "u",
      }),
    );
    const saved = loadWalletState(file, "preprod");
    expect(saved).toMatchObject({ shielded: "s", unshielded: "u" });
    expect(saved?.dust).toBeUndefined();
  });

  it("saves on demand, never two saves at once, and reports a failed save", async () => {
    const dir = tempDir();
    const file = join(dir, "state.json");
    let calls = 0;
    const slow = {
      ...wallets("b"),
      shielded: {
        serializeState: async () => {
          calls++;
          await new Promise((r) => setTimeout(r, 20));
          return "shielded-b";
        },
      },
    };
    const saver = walletStateSaver(slow, file, "preprod", 60_000);
    await Promise.all([saver.saveNow(), saver.saveNow()]);
    saver.stop();
    expect(calls).toBe(1);
    expect(JSON.parse(readFileSync(file, "utf8")).shielded).toBe("shielded-b");

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = {
      ...wallets(),
      dust: { serializeState: async () => Promise.reject(new Error("boom")) },
    };
    const bad = walletStateSaver(failing, join(dir, "bad.json"), "preprod", 60_000);
    await bad.saveNow();
    bad.stop();
    expect(existsSync(join(dir, "bad.json"))).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("boom"));
    warn.mockRestore();
  });
});
