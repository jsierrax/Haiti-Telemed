/*
  Multi-station clinic visit drafts and storage abstraction (doc/CLINIC_WORKFLOW.md).
  A single visit moves off-chain across five clinic stations before the doctor anchors one salted
  commitment on Midnight:
    welcome (check-in) -> nurse (constants) -> triage -> labs -> doctor -> recorded
*/
import type { VisitInput } from "../../lib/api";
import { today } from "../../lib/visitForm";
import type { Vault } from "../vault";
import { parsePatientCard } from "../visitCopy";

export const STATION_ROLES = ["welcome", "nurse", "triage", "labs", "doctor"] as const;
export type StationRole = (typeof STATION_ROLES)[number];

export const DRAFT_STAGES = ["welcome", "nurse", "triage", "labs", "doctor", "recorded"] as const;
export type DraftStage = (typeof DRAFT_STAGES)[number];

export const TRIAGE_PRIORITIES = ["routine", "urgent", "emergency"] as const;
export type TriagePriority = (typeof TRIAGE_PRIORITIES)[number];

export type SectionStamp = {
  readonly staffName: string;
  readonly role: StationRole;
  readonly updatedAt: string;
};

export type CheckInData = {
  readonly localId: string;
  readonly age: string;
  readonly sex: string;
  readonly language: string;
  readonly visitDate: string;
};

export type ConstantsData = {
  readonly heartRate: string;
  readonly oxygen: string;
  readonly respiratoryRate: string;
  readonly systolic: string;
  readonly diastolic: string;
  readonly temperatureC: string;
  readonly bmi: string;
};

export type TriageData = {
  readonly priority: TriagePriority | "";
  readonly chiefComplaint: string;
  readonly notes: string;
  readonly skipLabs: boolean;
};

export type LabsData = {
  readonly hematocrit: string;
  readonly glucose: string;
  readonly hdl: string;
  readonly ldl: string;
  readonly hemoglobin: string;
  readonly creatinine: string;
  readonly partial: boolean;
};

export type DoctorData = {
  readonly ecg: string;
  readonly otoscope: string;
  readonly clinicalNotes: string;
};

export type VisitDraft = {
  /** Local ticket identifier, e.g. `AQ-0001`. */
  readonly id: string;
  /** Raw patient card (`tpc1.<ref>.<pub>` or 64-hex pseudonym). */
  readonly patientCard: string;
  /** Patient's 64-hex visit pseudonym for this clinic. */
  readonly patientRef: string;
  /** Patient's per-clinic X25519 public key when present on their card. */
  readonly encPub: string | null;
  readonly stage: DraftStage;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly checkIn: CheckInData;
  readonly constants: ConstantsData;
  readonly triage: TriageData;
  readonly labs: LabsData;
  readonly doctor: DoctorData;
  readonly stamps: Partial<Record<StationRole, SectionStamp>>;
  /** Set once the doctor records the visit on Midnight. */
  readonly commitmentHex?: string;
};

export const EMPTY_CONSTANTS: ConstantsData = {
  heartRate: "",
  oxygen: "",
  respiratoryRate: "",
  systolic: "",
  diastolic: "",
  temperatureC: "",
  bmi: "",
};

export const EMPTY_TRIAGE: TriageData = {
  priority: "",
  chiefComplaint: "",
  notes: "",
  skipLabs: false,
};

export const EMPTY_LABS: LabsData = {
  hematocrit: "",
  glucose: "",
  hdl: "",
  ldl: "",
  hemoglobin: "",
  creatinine: "",
  partial: false,
};

export const EMPTY_DOCTOR: DoctorData = {
  ecg: "",
  otoscope: "",
  clinicalNotes: "",
};

/** Storage abstraction for clinic drafts: browser vault today, Clinic LAN Hub in multi-station mode. */
export type DraftStore = {
  list(): Promise<VisitDraft[]>;
  save(draft: VisitDraft): Promise<VisitDraft[]>;
  remove(id: string): Promise<VisitDraft[]>;
};

export const VAULT_DRAFTS_KEY = "clinic/drafts";

/** Encrypted browser-vault implementation of `DraftStore` for single-tablet clinics. */
export class VaultDraftStore implements DraftStore {
  constructor(private readonly vault: Vault) {}

  async list(): Promise<VisitDraft[]> {
    return (await this.vault.get<VisitDraft[]>(VAULT_DRAFTS_KEY)) ?? [];
  }

  async save(draft: VisitDraft): Promise<VisitDraft[]> {
    const existing = await this.list();
    const idx = existing.findIndex((d) => d.id === draft.id);
    const next =
      idx >= 0
        ? [...existing.slice(0, idx), draft, ...existing.slice(idx + 1)]
        : [...existing, draft];
    await this.vault.put(VAULT_DRAFTS_KEY, next);
    return next;
  }

  async remove(id: string): Promise<VisitDraft[]> {
    const next = (await this.list()).filter((d) => d.id !== id);
    await this.vault.put(VAULT_DRAFTS_KEY, next);
    return next;
  }
}

/** Computes the site prefix (`AQ` for Aquin, `S1`..`S4` for Satellite clinics). */
export function sitePrefixOf(site = "Aquin"): string {
  return site.toLowerCase().includes("satellite") ? `S${site.match(/\d+/)?.[0] ?? "C"}` : "AQ";
}

/**
 * Generates the next unused sequential clinic patient ID (e.g. `AQ-0001`, `S2-0005`), taking into
 * account both recorded visits and active/recorded drafts so IDs never collide.
 */
export function nextPatientLocalId(existingIds: readonly string[], site = "Aquin"): string {
  const prefix = sitePrefixOf(site);
  const pattern = new RegExp(`^${prefix}-(\\d+)$`, "i");
  const used = new Set<string>();
  let max = 0;
  for (const raw of existingIds) {
    const id = raw.trim().toUpperCase();
    if (!id) continue;
    used.add(id);
    const match = pattern.exec(id);
    if (match?.[1]) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
  }
  let n = max + 1;
  while (used.has(`${prefix}-${String(n).padStart(4, "0")}`)) n++;
  return `${prefix}-${String(n).padStart(4, "0")}`;
}

/** Generates a short human-friendly local ticket ID (e.g. `AQ-0001`, `S1-0002`). */
export function nextTicketId(drafts: readonly VisitDraft[], site = "Aquin"): string {
  const prefix = sitePrefixOf(site);
  const used = new Set(drafts.map((d) => d.id.toUpperCase()));
  let n = drafts.length + 1;
  while (used.has(`${prefix}-${String(n).padStart(4, "0")}`)) n++;
  return `${prefix}-${String(n).padStart(4, "0")}`;
}

/** Creates a checked-in visit draft ready to be sent to the Nurse station. */
export function createDraft(params: {
  id: string;
  patientCard: string;
  checkIn: Partial<CheckInData>;
  stamp?: SectionStamp;
  now?: string;
}): VisitDraft | null {
  const card = parsePatientCard(params.patientCard);
  if (!card) return null;
  const at = params.now ?? new Date().toISOString();
  const localId = params.checkIn.localId?.trim() || params.id;
  return {
    id: params.id,
    patientCard: card.encPub ? `tpc1.${card.patientRef}.${card.encPub}` : card.patientRef,
    patientRef: card.patientRef,
    encPub: card.encPub,
    stage: "nurse",
    createdAt: at,
    updatedAt: at,
    checkIn: {
      localId,
      age: params.checkIn.age ?? "",
      sex: params.checkIn.sex ?? "",
      language: params.checkIn.language ?? "",
      visitDate: params.checkIn.visitDate || today(),
    },
    constants: { ...EMPTY_CONSTANTS },
    triage: { ...EMPTY_TRIAGE },
    labs: { ...EMPTY_LABS },
    doctor: { ...EMPTY_DOCTOR },
    stamps: params.stamp ? { welcome: params.stamp } : {},
  };
}

/** The next workflow stage after a station finishes its section. */
export function nextStageAfter(role: StationRole, skipLabs = false): DraftStage {
  switch (role) {
    case "welcome":
      return "nurse";
    case "nurse":
      return "triage";
    case "triage":
      return skipLabs ? "doctor" : "labs";
    case "labs":
      return "doctor";
    case "doctor":
      return "recorded";
  }
}

/** Finds the most recent active (unrecorded) draft for a patient card or pseudonym. */
export function findActiveDraftByCard(
  drafts: readonly VisitDraft[],
  rawCard: string,
): VisitDraft | null {
  const card = parsePatientCard(rawCard);
  if (!card) return null;
  for (let i = drafts.length - 1; i >= 0; i--) {
    const d = drafts[i];
    if (d && d.stage !== "recorded" && d.patientRef === card.patientRef) return d;
  }
  return null;
}

/** Converts a multi-station draft into the `VisitInput` shape expected by `checkVisit` and `visitFromInput`. */
export function draftToVisitInput(draft: VisitDraft): VisitInput {
  const ecgParts = [draft.doctor.ecg.trim()];
  if (draft.triage.priority) {
    ecgParts.push(`[triage:${draft.triage.priority}]`);
  }
  const ecgCombined = ecgParts.filter(Boolean).join(" ").slice(0, 500);
  const otoParts = [draft.doctor.otoscope.trim()];
  if (draft.doctor.clinicalNotes.trim()) {
    otoParts.push(draft.doctor.clinicalNotes.trim());
  }
  const otoCombined = otoParts.filter(Boolean).join(" | ").slice(0, 500);
  return {
    patient: {
      localId: draft.checkIn.localId,
      age: draft.checkIn.age,
      sex: draft.checkIn.sex,
      language: draft.checkIn.language,
    },
    visitDate: draft.checkIn.visitDate,
    values: {
      heartRate: draft.constants.heartRate,
      oxygen: draft.constants.oxygen,
      respiratoryRate: draft.constants.respiratoryRate,
      systolic: draft.constants.systolic,
      diastolic: draft.constants.diastolic,
      temperatureC: draft.constants.temperatureC,
      bmi: draft.constants.bmi,
      hematocrit: draft.labs.hematocrit,
      glucose: draft.labs.glucose,
      hdl: draft.labs.hdl,
      ldl: draft.labs.ldl,
      hemoglobin: draft.labs.hemoglobin,
      creatinine: draft.labs.creatinine,
    },
    notes: {
      ecg: ecgCombined,
      otoscope: otoCombined,
    },
  };
}

/** Whether a draft has partial progress saved at its current stage (shown with a half-filled ring). */
export function isPartialDraft(draft: VisitDraft): boolean {
  if (draft.stage === "labs") {
    const vals = [
      draft.labs.hematocrit,
      draft.labs.glucose,
      draft.labs.hdl,
      draft.labs.ldl,
      draft.labs.hemoglobin,
      draft.labs.creatinine,
    ];
    return draft.labs.partial || vals.some((v) => v.trim() !== "");
  }
  if (draft.stage === "nurse") {
    return Object.values(draft.constants).some((v) => v.trim() !== "");
  }
  if (draft.stage === "triage") {
    return (
      draft.triage.priority !== "" ||
      draft.triage.chiefComplaint.trim() !== "" ||
      draft.triage.notes.trim() !== ""
    );
  }
  if (draft.stage === "doctor") {
    return (
      draft.doctor.ecg.trim() !== "" ||
      draft.doctor.otoscope.trim() !== "" ||
      draft.doctor.clinicalNotes.trim() !== ""
    );
  }
  return false;
}
