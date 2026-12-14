import "fake-indexeddb/auto";
import {
  type Ledger,
  pureCircuits,
} from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/lang";
import * as indexer from "./chain/indexer";
import RoleGate, { VaultBar } from "./components/RoleGate";
import { readSettings, type Settings } from "./settings";
import { createRole, roleHasVault, unlockedVault } from "./store";
import { freshVaults } from "./testVaults";
import { exportBackup, fromHex, toHex } from "./vault";

const adminSettingsResult = readSettings({
  VITE_CONTRACT_ADDRESS: "ab".repeat(32),
  VITE_NETWORK_ID: "undeployed",
  VITE_PAYERS: "hrdf,own",
  VITE_HRDF_SERVICE: "http://127.0.0.1:8790",
});
const adminSettings = (adminSettingsResult.ok ? adminSettingsResult.settings : null) as Settings;
const REAL_ADMIN_HEX = "11".repeat(32);
const WRONG_ADMIN_HEX = "22".repeat(32);
const REAL_ADMIN_KEY = fromHex(REAL_ADMIN_HEX);

beforeEach(async () => {
  setLang("en");
  await freshVaults(false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The page behind its gate, and the status bar's vault item, which shows once the vault is open.
const page = (role: "admin" | "clinic" | "patient", settings?: Settings) =>
  render(
    <>
      <RoleGate role={role} title={role} {...(settings ? { settings } : {})}>
        <p>{role}'s page</p>
      </RoleGate>
      <VaultBar role={role} />
    </>,
  );

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("each role's page behind its own vault", () => {
  it("shows nothing of the page until the role's vault is made, then locks and unlocks it", async () => {
    page("clinic");
    await screen.findByRole("heading", { name: "A passphrase for this vault" });
    expect(screen.queryByText("clinic's page")).toBeNull();

    type("Passphrase", "short");
    type("The passphrase again", "short");
    fireEvent.click(screen.getByRole("button", { name: "Create the vault" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "The passphrase needs at least 8 characters.",
    );
    type("Passphrase", "clinic passphrase");
    type("The passphrase again", "clinic passphrase!");
    fireEvent.click(screen.getByRole("button", { name: "Create the vault" }));
    expect(screen.getByRole("alert").textContent).toBe("The two passphrases differ.");
    type("The passphrase again", "clinic passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Create the vault" }));
    await screen.findByText("clinic's page");
    expect(screen.getByTestId("vault-open").textContent).toContain(
      "The clinic's vault is unlocked.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Lock" }));
    await screen.findByRole("heading", { name: "Unlock this vault" });
    expect(screen.queryByText("clinic's page")).toBeNull();
    expect(unlockedVault("clinic")).toBeNull();

    type("Passphrase", "wrong passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That passphrase doesn't open it.");
    type("Passphrase", "clinic passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    await screen.findByText("clinic's page");
  });

  it("asks the patient for their own vault, even when the clinic's is open, in French", async () => {
    act(() => setLang("fr"));
    page("clinic");
    await screen.findByLabelText("Phrase secrète");
    type("Phrase secrète", "clinic passphrase");
    type("La phrase secrète, à nouveau", "clinic passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Créer le coffre" }));
    await screen.findByText("clinic's page");
    cleanup();
    page("patient");
    await screen.findByRole("heading", { name: "Une phrase secrète pour ce coffre" });
    expect(screen.queryByText("patient's page")).toBeNull();
    expect(unlockedVault("patient")).toBeNull();
  });

  it("refuses to create an admin vault without the contract's deployment secret, and stores it once verified", async () => {
    const readSpy = vi
      .spyOn(indexer, "readLedger")
      .mockResolvedValue({ admin: pureCircuits.adminId(REAL_ADMIN_KEY) } as unknown as Ledger);

    page("admin", adminSettings);
    await screen.findByTestId("gate-admin-notice");
    await waitFor(() => {
      expect(readSpy).toHaveBeenCalled();
    });

    type("Secret (64 hexadecimal characters)", WRONG_ADMIN_HEX);
    type("Passphrase", "admin passphrase");
    type("The passphrase again", "admin passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Create the vault" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This isn't the administrator's secret for this contract.",
    );
    expect(screen.queryByText("admin's page")).toBeNull();
    expect(await roleHasVault("admin")).toBe(false);

    type("Secret (64 hexadecimal characters)", REAL_ADMIN_HEX);
    fireEvent.click(screen.getByRole("button", { name: "Create the vault" }));

    await screen.findByText("admin's page");
    await waitFor(async () => {
      const saved = await unlockedVault("admin")?.get<Uint8Array>("admin/secret");
      expect(saved && toHex(saved)).toBe(REAL_ADMIN_HEX);
    });
  });

  it("refuses an admin backup whose secret doesn't match the on-chain administrator", async () => {
    // Make a valid encrypted backup for "admin", but containing the wrong secret.
    await createRole("admin", "backup passphrase");
    const tmp = unlockedVault("admin");
    if (!tmp) throw new Error("expected unlocked admin vault");
    await tmp.put("admin/secret", fromHex(WRONG_ADMIN_HEX));
    const wrongBackup = JSON.stringify(await exportBackup(tmp, "backup passphrase"));
    await freshVaults(false);

    vi.spyOn(indexer, "readLedger").mockResolvedValue({
      admin: pureCircuits.adminId(REAL_ADMIN_KEY),
    } as unknown as Ledger);

    page("admin", adminSettings);
    await screen.findByTestId("gate-admin-notice");

    const fileInput = screen.getByLabelText("Backup file");
    const file = new File([wrongBackup], "telesphoros-admin-backup.json", {
      type: "application/json",
    });
    // jsdom's File.text() isn't always implemented on older environments; ensure it works cleanly.
    Object.defineProperty(file, "text", { value: async () => wrongBackup });
    fireEvent.change(fileInput, { target: { files: [file] } });
    type("The backup's passphrase", "backup passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This isn't the administrator's secret for this contract.",
    );
    expect(screen.queryByText("admin's page")).toBeNull();
    expect(await roleHasVault("admin")).toBe(false);
  });
});
