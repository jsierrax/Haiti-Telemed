/*
  Station role permissions for least-privilege access inside the clinic (doc/CLINIC_WORKFLOW.md,
  "Station logins and permissions"). Enforced both in the UI and on the Clinic LAN Hub.
*/
import {
  EMPTY_CONSTANTS,
  EMPTY_DOCTOR,
  EMPTY_LABS,
  EMPTY_TRIAGE,
  type StationRole,
  type VisitDraft,
} from "./drafts";

export type DraftSection = "checkIn" | "constants" | "triage" | "labs" | "doctor";

const VIEW_PERMISSIONS: Record<StationRole, readonly DraftSection[]> = {
  welcome: ["checkIn"],
  nurse: ["checkIn", "constants"],
  triage: ["checkIn", "constants", "triage"],
  labs: ["checkIn", "triage", "labs"],
  doctor: ["checkIn", "constants", "triage", "labs", "doctor"],
};

const EDIT_PERMISSIONS: Record<StationRole, readonly DraftSection[]> = {
  welcome: ["checkIn"],
  nurse: ["constants"],
  triage: ["triage"],
  labs: ["labs"],
  doctor: ["doctor"],
};

export const canViewSection = (role: StationRole, section: DraftSection): boolean =>
  VIEW_PERMISSIONS[role].includes(section);

export const canEditSection = (role: StationRole, section: DraftSection): boolean =>
  EDIT_PERMISSIONS[role].includes(section);

/** Only the Doctor station may sign off and anchor `recordVisit` on Midnight. */
export const canRecordVisit = (role: StationRole): boolean => role === "doctor";

/** Welcome desk manages patient check-in, the Researcher QR dispenser, and checkout (`To give`). */
export const canUseDispenser = (role: StationRole): boolean => role === "welcome";

export const canManageStaff = (role: StationRole): boolean => role === "doctor";

/**
 * Redacts sections that `role` is not permitted to view so no disallowed clinical data crosses
 * the boundary (used both by the UI and the Clinic LAN Hub server).
 */
export function stripDraftForRole(draft: VisitDraft, role: StationRole): VisitDraft {
  return {
    ...draft,
    constants: canViewSection(role, "constants") ? draft.constants : { ...EMPTY_CONSTANTS },
    triage: canViewSection(role, "triage")
      ? role === "labs"
        ? { ...EMPTY_TRIAGE, priority: draft.triage.priority, skipLabs: draft.triage.skipLabs }
        : draft.triage
      : { ...EMPTY_TRIAGE },
    labs: canViewSection(role, "labs") ? draft.labs : { ...EMPTY_LABS },
    doctor: canViewSection(role, "doctor") ? draft.doctor : { ...EMPTY_DOCTOR },
  };
}
