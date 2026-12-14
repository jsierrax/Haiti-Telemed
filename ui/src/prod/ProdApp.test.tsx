import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/lang";
import { PROD_KEYS, translateProd } from "./i18n";
import ProdApp from "./ProdApp";
import { readSettings } from "./settings";
import { setConnection } from "./wallet";

const settings = readSettings({
  VITE_CONTRACT_ADDRESS: "ab411245a0dd7bc0721a388b07441d3b4e49303b324222d539c113d291ac3b38",
  VITE_NETWORK_ID: "undeployed",
  VITE_PAYERS: "own",
});

function installWallet(networkId = "undeployed") {
  const api = {
    getConfiguration: async () => ({
      indexerUri: "http://127.0.0.1:8088/api/v4/graphql",
      indexerWsUri: "ws://127.0.0.1:8088/api/v4/graphql/ws",
      substrateNodeUri: "ws://127.0.0.1:9944",
      networkId,
    }),
    getShieldedAddresses: async () => ({
      shieldedAddress: "mn_shield-addr_undeployed1abc",
      shieldedCoinPublicKey: "aa",
      shieldedEncryptionPublicKey: "bb",
    }),
    getUnshieldedAddress: async () => ({ unshieldedAddress: "mn_addr_undeployed1xyz" }),
    getDustAddress: async () => ({ dustAddress: "mn_dust_undeployed1d" }),
  };
  const wallet = {
    rdns: "t",
    name: "Test wallet",
    icon: "",
    apiVersion: "4.0.1",
    connect: async (_networkId: string) => api,
  };
  (globalThis as { midnight?: unknown }).midnight = { test: wallet };
  return wallet;
}

beforeEach(() => {
  setLang("en");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (globalThis as { midnight?: unknown }).midnight;
  window.location.hash = "#/";
  act(() => setConnection(null));
});

describe("production page", () => {
  it("stops on wrong settings and names them", () => {
    render(<ProdApp settings={readSettings({ VITE_NETWORK_ID: "mainnet" })} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "This page was built with wrong settings",
    );
    const list = screen.getByRole("alert");
    expect(list.textContent).toContain("VITE_CONTRACT_ADDRESS: missing.");
    expect(list.textContent).toContain("VITE_NETWORK_ID: not one of");
    expect(screen.queryByText("Wallet")).toBeNull();
  });

  it("shows the network, and that a patient needs no wallet", async () => {
    render(<ProdApp settings={settings} />);
    expect(screen.getByText("a local devnet, for testing")).toBeTruthy();
    expect(await screen.findByText(/No Midnight wallet in this browser/)).toBeTruthy();
  });

  it("connects a wallet, reconnects it, and keeps its addresses folded until opened", async () => {
    const wallet = installWallet();
    const connectSpy = vi.spyOn(wallet, "connect");
    render(<ProdApp settings={settings} />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    const details = await screen.findByTestId("wallet-details");
    expect(details.hasAttribute("open")).toBe(false);
    expect(within(details).getByTestId("wallet-unshielded").textContent).toBe(
      "mn_addr_undeployed1xyz",
    );
    expect(within(details).getByText("http://127.0.0.1:8088/api/v4/graphql")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    await screen.findByRole("button", { name: "Reconnect" });
    expect(connectSpy).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Forget the connection" }));
    expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
  });

  it("offers one Connect button for several wallets, connects the one picked and remembers it", async () => {
    const test = installWallet();
    const tried: string[] = [];
    const as = (name: string) => ({
      ...test,
      name,
      connect: async (networkId: string) => {
        tried.push(name);
        return test.connect(networkId);
      },
    });
    (globalThis as { midnight?: unknown }).midnight = {
      oneAm: as("1AM"),
      lace: as("lace"),
      gero: as("GeroWallet"),
    };
    localStorage.removeItem("telesphoros.wallet");
    render(<ProdApp settings={settings} />);
    const picker = (await screen.findByRole("combobox")) as HTMLSelectElement;
    expect(screen.getAllByRole("button", { name: "Connect" })).toHaveLength(1);
    expect(picker.value).toBe("oneAm");
    fireEvent.change(picker, { target: { value: "lace" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByTestId("wallet-unshielded")).toBeTruthy();
    expect(tried).toEqual(["lace"]);
    expect(localStorage.getItem("telesphoros.wallet")).toBe("lace");
    fireEvent.click(screen.getByRole("button", { name: "Forget the connection" }));
    expect(((await screen.findByRole("combobox")) as HTMLSelectElement).value).toBe("lace");
    localStorage.removeItem("telesphoros.wallet");
  });

  it("refuses a wallet on another network, in the reader's language", async () => {
    installWallet("preview");
    act(() => setLang("fr"));
    render(<ProdApp settings={settings} />);
    fireEvent.click(await screen.findByRole("button", { name: "Connecter" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "Le portefeuille est sur un autre réseau (preview). Passez-le sur undeployed, puis connectez-le à nouveau.",
    );
  });

  it("opens this browser's storage", async () => {
    render(<ProdApp settings={settings} />);
    expect((await screen.findByTestId("vault-ready")).textContent).toContain("0 entries stored.");
  });

  it("links the public party pages and shows the HRDF administrator link separately", () => {
    render(<ProdApp settings={settings} />);
    const parties = screen.getByRole("heading", { name: "Who are you?" })
      .parentElement as HTMLElement;
    const rows = parties.querySelectorAll("a.role-row");
    expect([...rows].map((a) => a.getAttribute("href"))).toEqual([
      "#/patient",
      "#/clinic",
      "#/researcher",
    ]);
    const adminLink = within(parties).getByTestId("admin-link");
    expect(adminLink.getAttribute("href")).toBe("#/admin");
  });

  it("hides the admin link and disables #/admin when VITE_ADMIN_ENABLED is false", () => {
    const publicOnly = readSettings({
      VITE_CONTRACT_ADDRESS: "ab411245a0dd7bc0721a388b07441d3b4e49303b324222d539c113d291ac3b38",
      VITE_NETWORK_ID: "undeployed",
      VITE_PAYERS: "own",
      VITE_ADMIN_ENABLED: "false",
    });
    window.location.hash = "#/";
    const { unmount } = render(<ProdApp settings={publicOnly} />);
    expect(screen.queryByTestId("admin-link")).toBeNull();
    unmount();

    window.location.hash = "#/admin";
    render(<ProdApp settings={publicOnly} />);
    expect(screen.getByTestId("admin-disabled").textContent).toContain(
      "Administrator access is disabled on this site",
    );
  });

  it("opens on the connect card: the name, the title's line, and the roles", () => {
    render(<ProdApp settings={settings} />);
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toBe(
      "TelesphorosDiabetes research, with patients' records kept private",
    );
    expect(screen.getByTestId("page-subtitle").textContent).toBe("Connect");
    expect(screen.getByRole("link", { name: /Connect as Patient/ }).getAttribute("href")).toBe(
      "#/patient",
    );
    expect(screen.getByRole("note").textContent).toContain("Synthetic data only");
    // The status bar says it too, and keeps the full reminder in its tooltip.
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByText("Synthetic data only").getAttribute("title")).toContain(
      "never enter a real patient's data",
    );
  });

  it("says it all in French too", () => {
    act(() => setLang("fr"));
    render(<ProdApp settings={settings} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
      "La recherche sur le diabète",
    );
    expect(screen.getByRole("link", { name: /Se connecter : Patient/ })).toBeTruthy();
    expect(screen.getByTestId("page-subtitle").textContent).toBe("Connexion");
    expect(screen.getByRole("heading", { name: "Ce navigateur" })).toBeTruthy();
    expect(screen.getByText("Données synthétiques uniquement")).toBeTruthy();
  });

  it("says when this browser can't keep secrets", async () => {
    vi.stubGlobal("indexedDB", undefined);
    render(<ProdApp settings={settings} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "This browser can't store secrets for the page (no IndexedDB in this browser)",
    );
  });
});

describe("production page text", () => {
  it("has every text in both languages, with the same placeholders", () => {
    for (const key of PROD_KEYS) {
      const en = translateProd("en", key);
      const fr = translateProd("fr", key);
      expect(fr, key).not.toBe("");
      const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(holes(fr), key).toEqual(holes(en));
    }
  });
});
