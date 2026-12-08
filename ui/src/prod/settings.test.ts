import { describe, expect, it } from "vitest";
import { readSettings } from "./settings";

const ADDRESS = "ab411245a0dd7bc0721a388b07441d3b4e49303b324222d539c113d291ac3b38";
const good = {
  VITE_CONTRACT_ADDRESS: ADDRESS,
  VITE_NETWORK_ID: "preprod",
  VITE_PROVERS: "device,wallet,service",
  VITE_PAYERS: "hrdf,researcher,own",
  VITE_HRDF_SERVICE: "https://fees.hrdf.example/",
};

describe("build settings", () => {
  it("accepts a full set, keeping the build's order", () => {
    const r = readSettings(good);
    expect(r).toEqual({
      ok: true,
      settings: {
        contractAddress: ADDRESS,
        networkId: "preprod",
        provers: ["device", "wallet", "service"],
        payers: ["hrdf", "researcher", "own"],
        hrdfService: "https://fees.hrdf.example",
        zkUrl: null,
        googleClientId: null,
        adminEnabled: true,
      },
    });
  });

  it("takes a Google client ID for Drive backups, and refuses anything else", () => {
    const id = "123456789012-abc123def456.apps.googleusercontent.com";
    const r = readSettings({ ...good, VITE_GOOGLE_CLIENT_ID: ` ${id} ` });
    expect(r.ok && r.settings.googleClientId).toBe(id);
    expect(readSettings({ ...good, VITE_GOOGLE_CLIENT_ID: "https://evil.example" })).toEqual({
      ok: false,
      errors: [{ name: "VITE_GOOGLE_CLIENT_ID", problem: "google client" }],
    });
  });

  it("defaults to proving on the device and HRDF paying", () => {
    const r = readSettings({ ...good, VITE_PROVERS: undefined, VITE_PAYERS: " " });
    expect(r.ok && r.settings.provers).toEqual(["device"]);
    expect(r.ok && r.settings.payers).toEqual(["hrdf"]);
  });

  it("needs no service when neither HRDF option is offered", () => {
    const r = readSettings({
      ...good,
      VITE_PROVERS: "device",
      VITE_PAYERS: "own",
      VITE_HRDF_SERVICE: "",
    });
    expect(r.ok && r.settings.hrdfService).toBeNull();
  });

  it("names every wrong setting at once", () => {
    const r = readSettings({
      VITE_CONTRACT_ADDRESS: "1234",
      VITE_NETWORK_ID: "mainnet",
      VITE_PROVERS: "device,cloud",
      VITE_PAYERS: "own,own",
      VITE_HRDF_SERVICE: "ftp://x",
    });
    expect(r).toEqual({
      ok: false,
      errors: [
        { name: "VITE_CONTRACT_ADDRESS", problem: "contract" },
        { name: "VITE_NETWORK_ID", problem: "network" },
        { name: "VITE_PROVERS", problem: "unknown option" },
        { name: "VITE_PAYERS", problem: "repeated option" },
        { name: "VITE_HRDF_SERVICE", problem: "url" },
      ],
    });
  });

  it("requires the contract, the network, and the service when HRDF pays", () => {
    const r = readSettings({ VITE_PAYERS: "hrdf" });
    expect(!r.ok && r.errors.map((e) => `${e.name} ${e.problem}`)).toEqual([
      "VITE_CONTRACT_ADDRESS missing",
      "VITE_NETWORK_ID missing",
      "VITE_HRDF_SERVICE missing",
    ]);
  });

  it("allows plain HTTP only on this computer", () => {
    const local = readSettings({ ...good, VITE_HRDF_SERVICE: "http://127.0.0.1:8790" });
    expect(local.ok && local.settings.hrdfService).toBe("http://127.0.0.1:8790");
    const remote = readSettings({ ...good, VITE_HRDF_SERVICE: "http://fees.hrdf.example" });
    expect(!remote.ok && remote.errors).toEqual([
      { name: "VITE_HRDF_SERVICE", problem: "insecure url" },
    ]);
  });

  it("accepts an address in capitals and an empty list item", () => {
    const r = readSettings({
      ...good,
      VITE_CONTRACT_ADDRESS: ADDRESS.toUpperCase(),
      VITE_PROVERS: "device,",
    });
    expect(r.ok && r.settings.contractAddress).toBe(ADDRESS);
    expect(r.ok && r.settings.provers).toEqual(["device"]);
  });

  it("takes an optional HTTPS address for the circuits' files", () => {
    const beside = readSettings(good);
    expect(beside.ok && beside.settings.zkUrl).toBe(null);
    const r2 = readSettings({ ...good, VITE_ZK_URL: "https://zk.example.org/telesphoros/" });
    expect(r2.ok && r2.settings.zkUrl).toBe("https://zk.example.org/telesphoros");
    const plain = readSettings({ ...good, VITE_ZK_URL: "http://zk.example.org" });
    expect(!plain.ok && plain.errors).toEqual([{ name: "VITE_ZK_URL", problem: "insecure url" }]);
  });

  it("enables the administrator page by default, allows disabling it, and refuses invalid values", () => {
    const def = readSettings(good);
    expect(def.ok && def.settings.adminEnabled).toBe(true);
    const off = readSettings({ ...good, VITE_ADMIN_ENABLED: "false" });
    expect(off.ok && off.settings.adminEnabled).toBe(false);
    const on = readSettings({ ...good, VITE_ADMIN_ENABLED: " TRUE " });
    expect(on.ok && on.settings.adminEnabled).toBe(true);
    const bad = readSettings({ ...good, VITE_ADMIN_ENABLED: "yes" });
    expect(bad).toEqual({
      ok: false,
      errors: [{ name: "VITE_ADMIN_ENABLED", problem: "boolean" }],
    });
  });
});
