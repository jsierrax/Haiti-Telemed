import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { vault } from "../store";
import { freshVaults } from "../testVaults";
import {
  createDraft,
  draftToVisitInput,
  findActiveDraftByCard,
  isPartialDraft,
  nextPatientLocalId,
  nextStageAfter,
  nextTicketId,
  VaultDraftStore,
} from "./drafts";

const REF = "11".repeat(32);
const PUB = "22".repeat(32);
const CARD = `tpc1.${REF}.${PUB}`;

beforeEach(async () => {
  await freshVaults();
});

describe("clinic visit drafts", () => {
  it("generates sequential site-prefixed ticket IDs and clinic patient IDs", () => {
    expect(nextTicketId([], "Aquin Community Hospital")).toBe("AQ-0001");
    expect(nextTicketId([], "Satellite clinic 2")).toBe("S2-0001");
    expect(nextPatientLocalId([], "Aquin Community Hospital")).toBe("AQ-0001");
    expect(nextPatientLocalId(["AQ-0001", "aq-0003", "SYN-99"], "Aquin Community Hospital")).toBe(
      "AQ-0004",
    );
    expect(nextPatientLocalId(["S2-0001", "S2-0002"], "Satellite clinic 2")).toBe("S2-0003");
  });

  it("creates, saves, updates, finds, and removes encrypted drafts in VaultDraftStore", async () => {
    const store = new VaultDraftStore(await vault("clinic"));
    const draft = createDraft({
      id: "AQ-0001",
      patientCard: CARD,
      checkIn: {
        localId: "SYN-0101",
        age: "44",
        sex: "F",
        language: "ht",
        visitDate: "2026-12-08",
      },
      stamp: { staffName: "Jean", role: "welcome", updatedAt: "2026-12-08T08:00:00Z" },
    });
    expect(draft).not.toBeNull();
    if (!draft) return;

    expect(draft.stage).toBe("nurse");
    await store.save(draft);

    const listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(findActiveDraftByCard(listed, CARD)?.id).toBe("AQ-0001");

    const updated = {
      ...draft,
      stage: nextStageAfter("nurse"),
      constants: {
        heartRate: "78",
        oxygen: "97",
        respiratoryRate: "16",
        systolic: "130",
        diastolic: "84",
        temperatureC: "36.8",
        bmi: "26.1",
      },
    };
    await store.save(updated);
    expect((await store.list())[0]?.stage).toBe("triage");

    await store.remove("AQ-0001");
    expect(await store.list()).toHaveLength(0);
  });

  it("advances stages across the 5 stations and supports skipping labs", () => {
    expect(nextStageAfter("welcome")).toBe("nurse");
    expect(nextStageAfter("nurse")).toBe("triage");
    expect(nextStageAfter("triage", false)).toBe("labs");
    expect(nextStageAfter("triage", true)).toBe("doctor");
    expect(nextStageAfter("labs")).toBe("doctor");
    expect(nextStageAfter("doctor")).toBe("recorded");
  });

  it("detects partial drafts and converts completed drafts to VisitInput", () => {
    const draft = createDraft({
      id: "AQ-0002",
      patientCard: CARD,
      checkIn: {
        localId: "SYN-0102",
        age: "52",
        sex: "M",
        language: "fr",
        visitDate: "2026-12-08",
      },
    });
    expect(draft).not.toBeNull();
    if (!draft) return;

    expect(isPartialDraft(draft)).toBe(false);
    const partialLabs = {
      ...draft,
      stage: "labs" as const,
      labs: { ...draft.labs, glucose: "162", partial: true },
    };
    expect(isPartialDraft(partialLabs)).toBe(true);

    const input = draftToVisitInput({
      ...partialLabs,
      triage: { priority: "urgent", chiefComplaint: "Fatigue", notes: "", skipLabs: false },
      doctor: { ecg: "Normal sinus", otoscope: "Clear", clinicalNotes: "Follow up in 2w" },
    });
    expect(input.patient.localId).toBe("SYN-0102");
    expect(input.values.glucose).toBe("162");
    expect(input.notes.ecg).toContain("Normal sinus");
    expect(input.notes.ecg).toContain("[triage:urgent]");
    expect(input.notes.otoscope).toContain("Follow up in 2w");
  });
});
