import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { View } from "../lib/api";
import { setLang } from "../lib/i18n";
import AttackerView from "./AttackerView";

const view: View = {
  lang: "en",
  patient: "Patient SYN-0001",
  patientRef: "Patient SYN-0001",
  public: {
    network: "simulator",
    contractAddress: "ab".repeat(32),
    bytes: 2636,
    admin: "90".repeat(32),
    clinics: { count: 2 },
    visits: { count: 1, root: "123" },
    studies: [{ id: "46".repeat(32), name: "FIU diabetes study", glucoseThreshold: 126 }],
    consents: ["bd".repeat(32)],
    answers: [
      {
        requestKey: "e1".repeat(32),
        study: "FIU diabetes study",
        participant: "bd".repeat(32),
        eligible: true,
      },
    ],
    rawStateHex: "00".repeat(40),
  },
  researcher: [
    {
      requestKey: "e1".repeat(32),
      at: "2026-10-31",
      answer: "eligible",
      participant: "bd".repeat(32),
      refusal: null,
    },
    {
      requestKey: "d5".repeat(32),
      at: "2026-10-31",
      answer: null,
      participant: null,
      refusal: "no active consent for this study",
    },
  ],
  clinic: {
    name: "Aquin Community Hospital",
    record: {
      patient: { syntheticId: "SYN-0001", age: 83, sex: "F", language: "fr" },
      visitDate: "2026-10-12",
      triage: {
        heartRate: 58,
        oxygen: 100,
        respiratoryRate: 20,
        systolic: 123,
        diastolic: 63,
        temperatureC: 36.1,
        bmi: 32.3,
      },
      labs: { glucose: 152, hematocrit: 45.1, hemoglobin: 11, hdl: 71, ldl: 160, creatinine: 1.2 },
      attachments: { ecg: "placeholder", otoscope: "placeholder" },
    },
    salt: "5a".repeat(32),
    commitment: "3f".repeat(32),
    encryptedBytes: 890,
    encryptedPreview: "43".repeat(48),
    pseudonymInStudy: "bd".repeat(32),
    visitPseudonym: "77".repeat(32),
  },
  tamper: { original: 152, changed: 151, originalMatches: true, matchesLedger: false },
};

describe("what an attacker sees", () => {
  afterEach(() => {
    cleanup();
    act(() => setLang("en"));
  });

  it("shows the clinic the full record", () => {
    render(<AttackerView view={view} />);
    const clinic = screen.getByRole("region", { name: /The clinic/ });
    expect(within(clinic).getByText("152 mg/dL")).toBeTruthy();
    expect(within(clinic).getByText(/SYN-0001/)).toBeTruthy();
  });

  it("shows the public no record value, no patient ID and no salt", () => {
    render(<AttackerView view={view} />);
    const text = screen.getByRole("region", { name: /public ledger/ }).textContent ?? "";
    expect(text).not.toContain("152");
    expect(text).not.toContain("SYN-0001");
    expect(text).not.toContain("5a5a5a");
    expect(text).toContain("YES");
  });

  it("shows the researcher yes/no answers and refusals only", () => {
    render(<AttackerView view={view} />);
    const researcher = screen.getByRole("region", { name: /researcher/ });
    expect(within(researcher).getByText("Yes, eligible")).toBeTruthy();
    expect(
      within(researcher).getByText(/No answer arrived\. Shown for the demo only/),
    ).toBeTruthy();
    expect(researcher.textContent).not.toContain("152");
  });

  it("shows that a changed record matches nothing on the ledger", () => {
    render(<AttackerView view={view} />);
    expect(screen.getByText(/matches nothing on the ledger/)).toBeTruthy();
  });

  it("shows everything in French, with French decimals", () => {
    act(() => setLang("fr"));
    render(<AttackerView view={{ ...view, lang: "fr", patientRef: "le patient SYN-0001" }} />);
    const clinic = screen.getByRole("region", { name: /La clinique/ });
    expect(within(clinic).getByText("Glycémie")).toBeTruthy();
    expect(within(clinic).getByText("1,2 mg/dL")).toBeTruthy();
    expect(within(clinic).getByText("36,1 °C")).toBeTruthy();
    expect(screen.getByRole("region", { name: /registre public/ })).toBeTruthy();
    expect(screen.getByText("Oui, admissible")).toBeTruthy();
    expect(screen.getByText("Pour le patient SYN-0001 :")).toBeTruthy();
    expect(screen.getByText(/1 engagement salé, qui cache/)).toBeTruthy();
    expect(screen.getByText(/2 enregistrées/)).toBeTruthy();
    expect(screen.getByText(/ne correspond à rien dans le registre/)).toBeTruthy();
  });

  it("keeps record values out of the public column in French too", () => {
    act(() => setLang("fr"));
    render(<AttackerView view={view} />);
    const text = screen.getByRole("region", { name: /registre public/ }).textContent ?? "";
    expect(text).not.toContain("152");
    expect(text).not.toContain("SYN-0001");
    expect(text).toContain("OUI");
  });
});
