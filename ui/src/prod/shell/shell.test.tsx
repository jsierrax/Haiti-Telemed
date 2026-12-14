import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../lib/lang";
import ProdApp from "../ProdApp";
import { readSettings } from "../settings";
import { connectedRole, connectRole, createRole, unlockedVault } from "../store";
import { freshVaults, TEST_PASSPHRASE } from "../testVaults";
import { setConnection } from "../wallet";
import { shortAddress } from "./WalletChip";

const settings = (network: string) =>
  readSettings({
    VITE_CONTRACT_ADDRESS: "ab".repeat(32),
    VITE_NETWORK_ID: network,
    VITE_PAYERS: "own",
  });

const LONG = "mn_addr_undeployed1h3ssm5ru2t6eqy4g3she78zlxn96e36ms6pq996aduvmateh9p9sk96u7s";

function installWallet() {
  const api = {
    getConfiguration: async () => ({
      indexerUri: "http://127.0.0.1:8088/api/v4/graphql",
      indexerWsUri: "ws://x",
      substrateNodeUri: "ws://y",
      networkId: "undeployed",
    }),
    getShieldedAddresses: async () => ({
      shieldedAddress: "s",
      shieldedCoinPublicKey: "aa",
      shieldedEncryptionPublicKey: "bb",
    }),
    getUnshieldedAddress: async () => ({ unshieldedAddress: LONG }),
    getDustAddress: async () => ({ dustAddress: "d" }),
  };
  (globalThis as { midnight?: unknown }).midnight = {
    test: {
      rdns: "t",
      name: "Test wallet",
      icon: "",
      apiVersion: "4.0.1",
      connect: async () => api,
    },
  };
}

beforeEach(() => {
  setLang("en");
  window.location.hash = "#/";
});
afterEach(() => {
  cleanup();
  delete (globalThis as { midnight?: unknown }).midnight;
  act(() => setConnection(null));
});

describe("the shell", () => {
  it("shows the network, with the synthetic-data reminder", () => {
    render(<ProdApp settings={settings("preprod")} />);
    const pill = screen.getByTestId("network-pill");
    expect(pill.textContent).toContain("Preprod");
    expect(pill.getAttribute("title")).toContain("Synthetic data only");
  });

  it("has no party tabs: connected as one role, another role's page is the connect screen", async () => {
    await freshVaults(false);
    window.location.hash = "#/clinic";
    render(<ProdApp settings={settings("undeployed")} />);
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
    expect(screen.getByTestId("page-subtitle").textContent).toBe("Clinic");
    await act(() => connectRole("clinic", () => createRole("clinic", TEST_PASSPHRASE)));
    expect(within(screen.getByTestId("role-chip")).getByRole("link").textContent).toBe("Clinic");

    await act(async () => {
      window.location.hash = "#/patient";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect((await screen.findByTestId("other-role")).textContent).toContain(
      "You're connected as Clinic",
    );
    expect(screen.queryByLabelText("Passphrase")).toBeNull();

    // Disconnecting locks the clinic's vault: the patient's page then asks for the patient's.
    fireEvent.click(
      within(screen.getByTestId("role-chip")).getByRole("button", { name: "Disconnect" }),
    );
    expect(unlockedVault("clinic")).toBeNull();
    await act(async () => {
      window.location.hash = "#/patient";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(
      await screen.findByRole("heading", { name: "A passphrase for this vault" }),
    ).toBeTruthy();
    expect(screen.queryByTestId("role-chip")).toBeNull();
  });

  it("connects one role at a time", async () => {
    await freshVaults(false);
    await connectRole("admin", () => createRole("admin", TEST_PASSPHRASE));
    await connectRole("researcher", () => createRole("researcher", TEST_PASSPHRASE));
    expect(connectedRole()).toBe("researcher");
    expect(unlockedVault("admin")).toBeNull();
  });

  it("says when there is no wallet, in French", () => {
    act(() => setLang("fr"));
    render(<ProdApp settings={settings("undeployed")} />);
    expect(screen.getByTestId("wallet-chip").textContent).toBe("Pas de portefeuille");
  });

  it("connects the wallet from the header, and shows its short address", async () => {
    installWallet();
    render(<ProdApp settings={settings("undeployed")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect wallet" }));
    const chip = await screen.findByText(shortAddress(LONG));
    expect(chip.textContent).toBe("mn_addr_undeployed…96u7s");
    expect(screen.getByText("Wallet connected: Test wallet")).toBeTruthy();
  });

  it("shows the settings' problems without the shell's tools", () => {
    render(<ProdApp settings={readSettings({})} />);
    expect(screen.queryByTestId("network-pill")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
  });
});
