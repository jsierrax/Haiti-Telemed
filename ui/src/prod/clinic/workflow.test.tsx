import "fake-indexeddb/auto";
import {
  type Ledger,
  pureCircuits,
} from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../lib/lang";
import * as indexer from "../chain/indexer";
import ClinicPage from "../pages/ClinicPage";
import PatientPage from "../pages/PatientPage";
import { encryptRequestPack, makeRequestPack } from "../requestPack";
import { readSettings, type Settings } from "../settings";
import { unlockedVault, vault } from "../store";
import { freshVaults } from "../testVaults";
import { fromHex, toHex } from "../vault";
import { createStaffAccount, STAFF_VAULT_KEY } from "./staff";

const result = readSettings({
  VITE_CONTRACT_ADDRESS: "ab".repeat(32),
  VITE_NETWORK_ID: "undeployed",
  VITE_PROVERS: "device,service",
  VITE_PAYERS: "hrdf,researcher,own",
  VITE_HRDF_SERVICE: "http://127.0.0.1:1",
});
const settings = (result.ok ? result.settings : null) as Settings;

const PATIENT_CARD = `tpc1.${"11".repeat(32)}.${"22".repeat(32)}`;
const STUDY_HEX = "4649552064696162657465732032303236202020202020202020202020202020";
const REQ_CODE_1 = `tsr1.${STUDY_HEX}.${"aa".repeat(32)}`;
const REQ_CODE_2 = `tsr1.${STUDY_HEX}.${"bb".repeat(32)}`;

beforeEach(async () => {
  setLang("en");
  await freshVaults();
  window.location.hash = "#/clinic/stations";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "#/";
});

describe("multi-station clinic workflow UI", () => {
  it("moves a patient visit offline from Welcome -> Nurse -> Triage -> Labs -> Doctor", async () => {
    render(<ClinicPage settings={settings} />);
    await screen.findByTestId("stations-workspace");

    // 1. Welcome desk check-in: Clinic's patient ID is prefilled with the next sequential ID.
    const localIdInput = screen.getByLabelText("Clinic's patient ID") as HTMLInputElement;
    expect(localIdInput.value).toBe("AQ-0001");
    fireEvent.change(screen.getByLabelText("Patient's pseudonym"), {
      target: { value: PATIENT_CARD },
    });
    fireEvent.change(localIdInput, {
      target: { value: "SYN-0099" },
    });
    fireEvent.change(screen.getByLabelText("Age"), { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText("Sex"), { target: { value: "F" } });
    fireEvent.change(screen.getByLabelText("Language of the visit"), { target: { value: "ht" } });
    fireEvent.click(screen.getByRole("button", { name: "Check in and send to nurse" }));

    expect((await screen.findByTestId("station-status")).textContent).toContain("AQ-0001");
    // After check-in, Clinic's patient ID automatically advances for the next patient.
    await waitFor(() => {
      expect(localIdInput.value).toBe("AQ-0002");
    });

    const openFirstRow = async () => {
      const row = await screen.findByTestId("station-draft-row");
      fireEvent.click(within(row).getByRole("button"));
    };

    // 2. Nurse (constants)
    fireEvent.click(screen.getByTestId("station-tab-nurse"));
    await openFirstRow();
    fireEvent.change(screen.getByLabelText(/Heart rate/), { target: { value: "76" } });
    fireEvent.change(screen.getByLabelText(/Oxygen/), { target: { value: "98" } });
    fireEvent.change(screen.getByLabelText(/Breathing/), { target: { value: "16" } });
    fireEvent.change(screen.getByLabelText(/Systolic/), { target: { value: "126" } });
    fireEvent.change(screen.getByLabelText(/Diastolic/), { target: { value: "82" } });
    fireEvent.change(screen.getByLabelText(/Temperature/), { target: { value: "36.8" } });
    fireEvent.change(screen.getByLabelText(/BMI/), { target: { value: "24.5" } });
    fireEvent.click(screen.getByTestId("nurse-send-triage"));

    // 3. Triage sees nurse constants and sends to labs
    fireEvent.click(screen.getByTestId("station-tab-triage"));
    await openFirstRow();
    expect(screen.getByText("76 bpm")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "urgent" } });
    fireEvent.change(screen.getByLabelText("Chief complaint"), { target: { value: "Dizziness" } });
    fireEvent.click(screen.getByTestId("triage-advance"));

    // 4. Labs saves partial draft, then completes and sends to doctor
    fireEvent.click(screen.getByTestId("station-tab-labs"));
    await openFirstRow();
    fireEvent.change(screen.getByLabelText(/Glucose/), { target: { value: "165" } });
    fireEvent.click(screen.getByTestId("labs-save-partial"));
    expect(await screen.findByText("Partial draft")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Hematocrit/), { target: { value: "41.0" } });
    fireEvent.change(screen.getByLabelText(/HDL/), { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText(/LDL/), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText(/Hemoglobin/), { target: { value: "13.2" } });
    fireEvent.change(screen.getByLabelText(/Creatinine/), { target: { value: "0.95" } });
    fireEvent.click(screen.getByTestId("labs-send-doctor"));

    // 5. Doctor sees consolidated constants + labs + audit trail and opens pre-commit review
    fireEvent.click(screen.getByTestId("station-tab-doctor"));
    await openFirstRow();
    expect(screen.getByText("165 mg/dL")).toBeTruthy();
    expect(screen.getByTestId("station-audit").textContent).toContain("Welcome desk");
    fireEvent.change(screen.getByLabelText("ECG (notes)"), { target: { value: "Normal sinus" } });
    fireEvent.click(screen.getByTestId("doctor-review-btn"));
    expect(await screen.findByText(/What becomes public: one salted commitment/)).toBeTruthy();
    const signoffTop = screen.getByTestId("doctor-signoff-top");
    const propsList = screen.getByTestId("detail-panel").querySelector(".station-props");
    expect(propsList).toBeTruthy();
    expect(
      signoffTop.compareDocumentPosition(propsList as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("enforces PIN login gate and locks non-doctor roles out of other stations", async () => {
    const clinicVault = await vault("clinic");
    const welcomeAcc = await createStaffAccount({
      name: "Claire",
      role: "welcome",
      pin: "1111",
      iterations: 1000,
    });
    const doctorAcc = await createStaffAccount({
      name: "Dr. Henri",
      role: "doctor",
      pin: "9999",
      iterations: 1000,
    });
    await clinicVault.put(STAFF_VAULT_KEY, [welcomeAcc, doctorAcc]);

    render(<ClinicPage settings={settings} />);
    await screen.findByTestId("staff-login-gate");

    // Wrong PIN is refused
    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Wrong PIN for this staff member.")).toBeTruthy();

    // Right PIN for Welcome desk signs in and disables Nurse/Labs/Doctor tabs
    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "1111" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByTestId("staff-chip")).textContent).toContain("Claire");
    expect((screen.getByTestId("station-tab-doctor") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("station-tab-labs") as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps Manage staff open during initial setup of multiple accounts before engaging the PIN gate", async () => {
    render(<ClinicPage settings={settings} />);
    await screen.findByTestId("stations-workspace");

    fireEvent.click(screen.getByTestId("staff-manage-btn"));
    await screen.findByTestId("staff-manage-panel");

    fireEvent.change(screen.getByLabelText("Staff name (stays local)"), {
      target: { value: "Claire" },
    });
    fireEvent.change(screen.getByLabelText("Station role"), { target: { value: "welcome" } });
    fireEvent.change(screen.getByLabelText("PIN (at least 4 digits)"), {
      target: { value: "1111" },
    });
    fireEvent.click(screen.getByTestId("staff-add-submit"));
    expect((await screen.findByTestId("staff-list")).textContent).toContain("Claire");

    // Panel stays open so a doctor account can still be added before locking.
    fireEvent.change(screen.getByLabelText("Staff name (stays local)"), {
      target: { value: "Dr. Henri" },
    });
    fireEvent.change(screen.getByLabelText("Station role"), { target: { value: "doctor" } });
    fireEvent.change(screen.getByLabelText("PIN (at least 4 digits)"), {
      target: { value: "9999" },
    });
    fireEvent.click(screen.getByTestId("staff-add-submit"));
    await screen.findByText("Dr. Henri");

    // Closing Manage staff engages the PIN login gate immediately.
    fireEvent.click(screen.getByTestId("staff-manage-btn"));
    expect(await screen.findByTestId("staff-login-gate")).toBeTruthy();
  });

  it("imports a researcher request pack at the welcome desk and cycles single-use QR codes", async () => {
    const pack = makeRequestPack({
      study: STUDY_HEX,
      studyName: "FIU diabetes 2026",
      codes: [REQ_CODE_1, REQ_CODE_2],
    });
    render(<ClinicPage settings={settings} />);
    await screen.findByTestId("welcome-dispenser");

    const file = new File([JSON.stringify(pack)], "pack.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: async () => JSON.stringify(pack) });
    fireEvent.change(screen.getByTestId("dispenser-import-input"), { target: { files: [file] } });

    expect((await screen.findByTestId("dispenser-code")).textContent).toBe(REQ_CODE_1);
    expect(screen.getByTestId("dispenser-remaining").textContent).toContain("2 of 2");

    fireEvent.click(screen.getByTestId("dispenser-next-btn"));
    expect(await screen.findByText(REQ_CODE_2)).toBeTruthy();
    expect(screen.getByTestId("dispenser-remaining").textContent).toContain("1 of 2");

    fireEvent.click(screen.getByTestId("dispenser-next-btn"));
    expect(await screen.findByTestId("dispenser-exhausted")).toBeTruthy();
  });

  it("automatically skips request codes already answered on the ledger without a clinic wallet", async () => {
    const answeredKey = toHex(
      pureCircuits.requestKey(fromHex("aa".repeat(32)), fromHex(STUDY_HEX)),
    );
    const fakeLedger = {
      answers: { member: (k: Uint8Array) => toHex(k) === answeredKey },
      clinics: { findPathForLeaf: () => null },
      registered: { member: () => false },
      studies: {
        member: (s: Uint8Array) => toHex(s) === STUDY_HEX,
        [Symbol.iterator]: () => [][Symbol.iterator](),
      },
      requests: { member: () => true },
      consents: { member: () => false },
    } as unknown as Ledger;
    vi.spyOn(indexer, "readLedger").mockResolvedValue(fakeLedger);

    const pack = makeRequestPack({
      study: STUDY_HEX,
      studyName: "FIU diabetes 2026",
      codes: [REQ_CODE_1, REQ_CODE_2],
    });
    render(<ClinicPage settings={settings} />);
    await screen.findByTestId("welcome-dispenser");

    const file = new File([JSON.stringify(pack)], "pack.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: async () => JSON.stringify(pack) });
    fireEvent.change(screen.getByTestId("dispenser-import-input"), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTestId("dispenser-code").textContent).toBe(REQ_CODE_2);
    });
    expect(screen.getByTestId("dispenser-remaining").textContent).toContain("1 of 2");
    expect(screen.getByTestId("dispenser-autocheck").textContent).toContain(
      "1 already answered on the ledger.",
    );
    expect(screen.getByTestId("dispenser-verified-badge").textContent).toContain(
      "Verified on Midnight",
    );
  });

  it("refuses unaccredited request packs, unlocks encrypted accredited packs, and filters letters from numeric fields", async () => {
    const validKey = toHex(pureCircuits.requestKey(fromHex("aa".repeat(32)), fromHex(STUDY_HEX)));
    const fakeLedger = {
      answers: { member: () => false },
      clinics: { findPathForLeaf: () => null },
      registered: { member: () => false },
      studies: {
        member: (s: Uint8Array) => toHex(s) === STUDY_HEX,
        [Symbol.iterator]: () => [][Symbol.iterator](),
      },
      requests: { member: (k: Uint8Array) => toHex(k) === validKey },
      consents: { member: () => false },
    } as unknown as Ledger;
    vi.spyOn(indexer, "readLedger").mockResolvedValue(fakeLedger);

    render(<ClinicPage settings={settings} />);
    await screen.findByTestId("welcome-dispenser");

    // 1. Numeric-only filtering on Age strips letters immediately
    const ageInput = screen.getByLabelText("Age") as HTMLInputElement;
    fireEvent.change(ageInput, { target: { value: "45yrs" } });
    expect(ageInput.value).toBe("45");

    // 2. Unaccredited pack (REQ_CODE_2 not opened on-chain) is rejected on import
    const badPack = makeRequestPack({
      study: STUDY_HEX,
      studyName: "FIU diabetes 2026",
      codes: [REQ_CODE_2],
    });
    const badFile = new File([JSON.stringify(badPack)], "bad.json", { type: "application/json" });
    Object.defineProperty(badFile, "text", { value: async () => JSON.stringify(badPack) });
    fireEvent.change(screen.getByTestId("dispenser-import-input"), {
      target: { files: [badFile] },
    });
    expect(
      await screen.findByText(/not opened on Midnight by an accredited researcher/),
    ).toBeTruthy();

    // 3. Passphrase-encrypted accredited pack unlocks cleanly and verifies on-chain
    const goodPack = makeRequestPack({
      study: STUDY_HEX,
      studyName: "FIU diabetes 2026",
      codes: [REQ_CODE_1],
    });
    const encJson = await encryptRequestPack(goodPack, "clinic-secret-99", 1000);
    const encFile = new File([encJson], "pack.enc.json", { type: "application/json" });
    Object.defineProperty(encFile, "text", { value: async () => encJson });
    fireEvent.change(screen.getByTestId("dispenser-import-input"), {
      target: { files: [encFile] },
    });
    await screen.findByTestId("dispenser-unlock-form");
    fireEvent.change(screen.getByLabelText("Request pack passphrase"), {
      target: { value: "clinic-secret-99" },
    });
    fireEvent.click(screen.getByTestId("dispenser-unlock-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("dispenser-code").textContent).toBe(REQ_CODE_1);
    });
    expect(screen.getByTestId("dispenser-verified-badge").textContent).toContain(
      "Verified on Midnight",
    );
  });
});

describe("patient welcome-desk pending request and guest mode", () => {
  it("lets a first-time patient save a researcher request for after their visit and supports guest lock", async () => {
    window.location.hash = "#/patient/requests";
    render(<PatientPage settings={settings} />);
    await screen.findByTestId("patient-unified-scan");

    // Enter a researcher request code while holding 0 visits
    fireEvent.change(screen.getByLabelText("Request code"), { target: { value: REQ_CODE_1 } });
    const saveBtn = await screen.findByTestId("save-pending-request");
    fireEvent.click(saveBtn);
    expect(await screen.findByTestId("pending-requests-list")).toBeTruthy();
    expect(screen.getByTestId("pending-request-row").textContent).toContain("FIU diabetes 2026");

    // Shared tablet guest mode locks the patient vault on Done
    fireEvent.click(screen.getByTestId("patient-guest-toggle"));
    expect(await screen.findByTestId("patient-guest-banner")).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByTestId("patient-guest-done"));
    });
    expect(unlockedVault("patient")).toBeNull();
  });
});
