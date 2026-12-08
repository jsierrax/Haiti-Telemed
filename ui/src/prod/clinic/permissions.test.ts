import { describe, expect, it } from "vitest";
import { createDraft } from "./drafts";
import {
  canEditSection,
  canRecordVisit,
  canUseDispenser,
  canViewSection,
  stripDraftForRole,
} from "./permissions";

const CARD = `tpc1.${"33".repeat(32)}.${"44".repeat(32)}`;

describe("station permissions", () => {
  it("enforces least privilege across all five station roles", () => {
    // Welcome desk: check-in and dispenser only, zero clinical data, no on-chain commit
    expect(canViewSection("welcome", "checkIn")).toBe(true);
    expect(canViewSection("welcome", "constants")).toBe(false);
    expect(canViewSection("welcome", "labs")).toBe(false);
    expect(canViewSection("welcome", "doctor")).toBe(false);
    expect(canUseDispenser("welcome")).toBe(true);
    expect(canRecordVisit("welcome")).toBe(false);

    // Nurse: constants only
    expect(canEditSection("nurse", "constants")).toBe(true);
    expect(canViewSection("nurse", "labs")).toBe(false);
    expect(canRecordVisit("nurse")).toBe(false);

    // Triage: views constants, edits triage
    expect(canViewSection("triage", "constants")).toBe(true);
    expect(canEditSection("triage", "triage")).toBe(true);
    expect(canViewSection("triage", "doctor")).toBe(false);
    expect(canRecordVisit("triage")).toBe(false);

    // Labs: edits labs, never sees doctor notes or constants
    expect(canEditSection("labs", "labs")).toBe(true);
    expect(canViewSection("labs", "constants")).toBe(false);
    expect(canViewSection("labs", "doctor")).toBe(false);
    expect(canRecordVisit("labs")).toBe(false);

    // Doctor: views everything, edits doctor notes, only role allowed to recordVisit
    expect(canViewSection("doctor", "constants")).toBe(true);
    expect(canViewSection("doctor", "triage")).toBe(true);
    expect(canViewSection("doctor", "labs")).toBe(true);
    expect(canEditSection("doctor", "doctor")).toBe(true);
    expect(canRecordVisit("doctor")).toBe(true);
  });

  it("redacts unauthorized sections when stripping drafts for a role", () => {
    const base = createDraft({
      id: "AQ-0001",
      patientCard: CARD,
      checkIn: {
        localId: "SYN-0001",
        age: "40",
        sex: "F",
        language: "ht",
        visitDate: "2026-12-08",
      },
    });
    if (!base) throw new Error("expected draft");
    const full = {
      ...base,
      constants: { ...base.constants, heartRate: "88" },
      triage: {
        priority: "urgent" as const,
        chiefComplaint: "Chest pain",
        notes: "Check ECG",
        skipLabs: false,
      },
      labs: { ...base.labs, glucose: "185" },
      doctor: { ecg: "Borderline QT", otoscope: "Normal", clinicalNotes: "Start metformin" },
    };

    const forWelcome = stripDraftForRole(full, "welcome");
    expect(forWelcome.checkIn.localId).toBe("SYN-0001");
    expect(forWelcome.constants.heartRate).toBe("");
    expect(forWelcome.triage.chiefComplaint).toBe("");
    expect(forWelcome.labs.glucose).toBe("");
    expect(forWelcome.doctor.clinicalNotes).toBe("");

    const forLabs = stripDraftForRole(full, "labs");
    expect(forLabs.triage.priority).toBe("urgent");
    expect(forLabs.triage.chiefComplaint).toBe("");
    expect(forLabs.labs.glucose).toBe("185");
    expect(forLabs.constants.heartRate).toBe("");
    expect(forLabs.doctor.ecg).toBe("");

    const forDoctor = stripDraftForRole(full, "doctor");
    expect(forDoctor.constants.heartRate).toBe("88");
    expect(forDoctor.labs.glucose).toBe("185");
    expect(forDoctor.doctor.clinicalNotes).toBe("Start metformin");
  });
});
