import "fake-indexeddb/auto";
import { visitFromInput } from "@telesphoros/backend/data/entry";
import { newBundle } from "@telesphoros/backend/storage/bundle";
import {
  type Ledger,
  pureCircuits,
} from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/lang";
import * as indexer from "./chain/indexer";
import PayerChoice, { defaultPayer, payersFor } from "./PayerChoice";
import PatientPage from "./pages/PatientPage";
import { makeProofFile, readProofFile } from "./proofFile";
import { readSettings, type Settings } from "./settings";
import { freshVaults } from "./testVaults";
import { fromHex, toHex } from "./vault";
import {
  encodeCopy,
  encryptCopyWithPassphrase,
  parsePatientCard,
  patientEncPublic,
  sealCopy,
} from "./visitCopy";

const result = readSettings({
  VITE_CONTRACT_ADDRESS: "ab".repeat(32),
  VITE_NETWORK_ID: "undeployed",
  VITE_PROVERS: "device",
  VITE_PAYERS: "hrdf,researcher,own",
  VITE_HRDF_SERVICE: "http://127.0.0.1:1",
});
const settings = (result.ok ? result.settings : null) as Settings;

const copyFor = (patientRef: string) =>
  encodeCopy(
    newBundle(
      visitFromInput(
        {
          patient: { localId: "AQ-1", age: "40", sex: "M", language: "fr" },
          visitDate: "2026-10-01",
          values: {
            heartRate: "70",
            oxygen: "98",
            respiratoryRate: "14",
            systolic: "120",
            diastolic: "80",
            temperatureC: "36.6",
            bmi: "24",
            hematocrit: "42",
            glucose: "95",
            hdl: "50",
            ldl: "100",
            hemoglobin: "14",
            creatinine: "0.9",
          },
          notes: { ecg: "", otoscope: "" },
        },
        "Satellite clinic 1",
        new Date("2026-11-01"),
      ),
      new Uint8Array(32).fill(9),
      fromHex(patientRef),
      (n) => new Uint8Array(n).fill(4),
    ),
  );

beforeEach(async () => {
  setLang("en");
  await freshVaults();
});
afterEach(() => cleanup());

describe("who pays a patient's fee", () => {
  it("suggests HRDF, and offers the researcher only for answers", () => {
    expect(defaultPayer(["own", "hrdf"])).toBe("hrdf");
    expect(defaultPayer(["own"])).toBe("own");
    expect(payersFor(["hrdf", "researcher", "own"], false)).toEqual(["hrdf", "own"]);
    expect(payersFor(["hrdf", "researcher", "own"], true)).toEqual(["hrdf", "researcher", "own"]);
  });

  it("warns that the patient's own wallet links their pseudonyms", () => {
    render(<PayerChoice offered={["hrdf", "own"]} value="own" onChange={() => {}} name="p" />);
    expect(screen.getByTestId("own-wallet-warning").textContent).toContain(
      "links your pseudonyms across studies",
    );
  });
});

describe("the proof file", () => {
  it("is read back, and nothing else is", () => {
    const f = makeProofFile("undeployed", "ab".repeat(32), "00ff");
    expect(readProofFile(JSON.stringify(f))).toEqual(f);
    expect(readProofFile("{}")).toBeNull();
    expect(readProofFile(JSON.stringify({ ...f, tx: "xyz" }))).toBeNull();
  });
});

describe("the patient's page", () => {
  /** Shows the card for the clinic whose ID is `clinicHex`, and returns the pseudonym on it. */
  const cardFor = async (clinicHex: string, label = "The clinic's ID") => {
    fireEvent.change(await screen.findByLabelText(label), { target: { value: clinicHex } });
    return (await screen.findByTestId("patient-ref")).textContent ?? "";
  };

  it("makes the patient's secret and shows their card for a clinic, with no wallet", async () => {
    // Each of the patient's actions is in its own view.
    window.location.hash = "#/patient/card";
    render(<PatientPage settings={settings} />);
    await screen.findByLabelText("The clinic's ID");
    expect(screen.queryByTestId("patient-ref")).toBeNull();
    const ref = await cardFor("09".repeat(32));
    expect(ref).toMatch(/^tpc1\.[0-9a-f]{64}\.[0-9a-f]{64}$/);
    expect(screen.getByRole("img", { name: "QR code of my pseudonym" })).toBeTruthy();
    // Another clinic sees another pseudonym.
    expect(await cardFor("0a".repeat(32))).not.toBe(ref);
    fireEvent.change(screen.getByLabelText("The clinic's ID"), { target: { value: "nope" } });
    expect(screen.getByText("A clinic ID is 64 hexadecimal characters.").getAttribute("role")).toBe(
      "alert",
    );
    expect(screen.queryByTestId("patient-ref")).toBeNull();
  });

  it("keeps a copy for this patient only, from a file, in French", async () => {
    act(() => setLang("fr"));
    window.location.hash = "#/patient/card";
    render(<PatientPage settings={settings} />);
    // The copy below was recorded by the clinic whose ID is 09…09.
    const cardText = await cardFor("09".repeat(32), "L'identifiant de la clinique");
    const card = parsePatientCard(cardText);
    if (!card?.encPub) throw new Error("expected patient card with encryption key");
    // Visits are received in their own view.
    await act(async () => {
      window.location.hash = "#/patient/visits";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    const input = screen.getByLabelText("Ouvrir un fichier") as HTMLInputElement;
    const open = async (text: string, expected: string) => {
      fireEvent.change(input, { target: { files: [new File([text], "visit.json")] } });
      // The line of the previous file is still shown until this one is read: wait for the new text.
      expect((await screen.findByText(expected)).getAttribute("data-testid")).toBe("received");
    };
    await open("hello", "Ce n'est pas une copie de consultation.");
    // A copy encrypted for another patient cannot be decrypted and is refused.
    const otherBundle = JSON.parse(copyFor("cd".repeat(32)));
    const otherPub = Array.from(
      patientEncPublic(new Uint8Array(32).fill(99), fromHex("09".repeat(32))),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    await open(
      sealCopy(otherBundle, otherPub),
      "Cette copie est pour un autre patient : elle n'a pas été ajoutée.",
    );
    // A copy encrypted for this patient's card decrypts automatically without a passphrase.
    const myBundle = JSON.parse(copyFor(card.patientRef));
    await open(sealCopy(myBundle, card.encPub), "Consultation ajoutée à cet appareil.");
    await open(sealCopy(myBundle, card.encPub), "Cette consultation est déjà sur cet appareil.");

    // A fallback passphrase-encrypted copy prompts for the passphrase before adding.
    const locked = await encryptCopyWithPassphrase(myBundle, "secret-code-123", 1_000);
    fireEvent.change(input, { target: { files: [new File([locked], "locked.json")] } });
    const passInput = await screen.findByLabelText("Phrase secrète de la clinique");
    fireEvent.change(passInput, { target: { value: "mauvaise-phrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Déchiffrer et ajouter la consultation" }));
    expect(
      (
        await screen.findByText("Cette phrase secrète n'ouvre pas ce fichier de consultation.")
      ).getAttribute("data-testid"),
    ).toBe("received");
    fireEvent.change(passInput, { target: { value: "secret-code-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Déchiffrer et ajouter la consultation" }));
    expect(
      (await screen.findByText("Cette consultation est déjà sur cet appareil.")).getAttribute(
        "data-testid",
      ),
    ).toBe("received");
    expect((await screen.findByTestId("patient-visits")).textContent).toContain(
      "2026-10-01, Satellite clinic 1 : glycémie 95 mg/dL.",
    );
  });

  const study = "FIU diabetes 2026".padEnd(32, " ");
  const studyHex = Buffer.from(study).toString("hex");
  const code = `tsr1.${studyHex}.${"5a".repeat(32)}`;

  it("reads a request, says why the answer would be refused, and warns before the own wallet", async () => {
    // Each of the patient's actions is in its own view.
    window.location.hash = "#/patient/requests";
    render(<PatientPage settings={settings} />);
    await screen.findByLabelText("Request code");
    fireEvent.change(screen.getByLabelText("Request code"), { target: { value: code } });
    expect(screen.getByTestId("asked").textContent).toContain("FIU diabetes 2026");
    // The footer says what is missing; an inline consent option is offered right on the page.
    expect(
      screen.getByText(/You haven't consented to this study/).closest("[role=status]"),
    ).toBeTruthy();
    const inlineConsent = screen.getByTestId("inline-consent");
    expect(
      within(inlineConsent).getByRole("button", { name: "Consent to FIU diabetes 2026" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Answer/ }).hasAttribute("disabled")).toBe(true);
    // HRDF is suggested; the patient's own wallet comes with its warning.
    // Each section has its own choice: look in the answer's.
    const answerRegion = screen.getByRole("region", { name: "Answer a researcher" });
    const answerPayer = within(answerRegion).getByRole("group", { name: "Who pays the fee?" });
    expect(screen.queryByTestId("own-wallet-warning")).toBeNull();
    fireEvent.click(within(answerPayer).getByRole("radio", { name: "The researcher" }));
    expect(inlineConsent.textContent).toContain("consent is paid by HRDF's service");
    fireEvent.click(within(answerPayer).getByRole("radio", { name: "My own wallet" }));
    expect(screen.getByTestId("own-wallet-warning").textContent).toContain(
      "links your pseudonyms across studies",
    );
    // Nothing has run: no stages to show yet.
    expect(screen.queryByTestId("result-panel")).toBeNull();
  });

  it("refuses what isn't a request code, in French", async () => {
    act(() => setLang("fr"));
    // Each of the patient's actions is in its own view.
    window.location.hash = "#/patient/requests";
    render(<PatientPage settings={settings} />);
    await screen.findByLabelText("Code de demande");
    fireEvent.change(screen.getByLabelText("Code de demande"), { target: { value: "bonjour" } });
    expect(screen.getByText("Ce n'est pas un code de demande.").getAttribute("role")).toBe("alert");
    fireEvent.change(screen.getByLabelText("Code de demande"), { target: { value: code } });
    expect(screen.getByTestId("asked").textContent).toContain("L'étude qui demande");
    expect(screen.getByText(/Vous n'avez pas consenti/).closest("[role=status]")).toBeTruthy();
    // The activity is a view of its own, in the sidebar.
    expect(screen.getByTestId("view-activity").textContent).toContain("Activité");
  });

  it("offers Who makes the proof? on Requests and remembers the prover choice across reloads", async () => {
    localStorage.clear();
    const multiProver: Settings = { ...settings, provers: ["device", "service"] };
    window.location.hash = "#/patient/requests";
    const first = render(<PatientPage settings={multiProver} />);
    await screen.findByLabelText("Request code");
    fireEvent.change(screen.getByLabelText("Request code"), { target: { value: code } });

    const answerRegion = screen.getByRole("region", { name: "Answer a researcher" });
    const proverGroup = within(answerRegion).getByRole("group", { name: "Who makes the proof?" });
    const hrdfRadio = within(proverGroup).getByRole("radio", {
      name: "HRDF's proving service",
    }) as HTMLInputElement;
    expect(hrdfRadio.checked).toBe(false);
    fireEvent.click(hrdfRadio);
    expect(hrdfRadio.checked).toBe(true);
    first.unmount();

    // After a reload (new mount), Consents and Requests both remember HRDF's proving service.
    window.location.hash = "#/patient/consents";
    const second = render(<PatientPage settings={multiProver} />);
    const consentsProver = await screen.findByRole("group", { name: "Who makes the proof?" });
    expect(
      (
        within(consentsProver).getByRole("radio", {
          name: "HRDF's proving service",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    second.unmount();
    localStorage.clear();
  });

  it("warns immediately when a scanned request code has already been answered on the ledger", async () => {
    const answeredKey = toHex(pureCircuits.requestKey(fromHex("5a".repeat(32)), fromHex(studyHex)));
    const fakeLedger = {
      answers: { member: (k: Uint8Array) => toHex(k) === answeredKey },
      answerVisits: { member: () => false },
      requests: { member: (k: Uint8Array) => toHex(k) === answeredKey },
      studies: {
        member: (s: Uint8Array) => toHex(s) === studyHex,
        lookup: () => ({ glucoseThreshold: 126n }),
        [Symbol.iterator]: () =>
          [[fromHex(studyHex), { glucoseThreshold: 126n }]][Symbol.iterator](),
      },
      consents: { member: () => false },
      registered: { member: () => false },
    } as unknown as Ledger;
    vi.spyOn(indexer, "readLedger").mockResolvedValue(fakeLedger);

    window.location.hash = "#/patient/requests";
    render(<PatientPage settings={settings} />);
    await screen.findByLabelText("Request code");
    fireEvent.change(screen.getByLabelText("Request code"), { target: { value: code } });

    await waitFor(() => {
      expect(screen.getByTestId("request-already-answered").textContent).toContain(
        "already been used",
      );
    });
    expect((screen.getByTestId("save-pending-request") as HTMLButtonElement).disabled).toBe(true);
    vi.restoreAllMocks();
  });
});
