/*
  Multi-station clinic workflow workspace (doc/CLINIC_WORKFLOW.md):
    Welcome desk (QR check-in + Researcher QR dispenser)
      -> Nurse (constants / vitals)
      -> Triage (review + priority + routing)
      -> Labs (laboratory values, partial draft save)
      -> Doctor (exam notes + single Midnight `recordVisit` sign-off + Visit Copy QR handover)

  Includes local station logins (PIN-gated least privilege) and optional Clinic LAN Hub sync.
*/
import { EntryError, visitFromInput } from "@telesphoros/backend/data/entry";
import { toRecord } from "@telesphoros/backend/data/record";
import { commitmentOf, newBundle, type VisitBundle } from "@telesphoros/backend/storage/bundle";
import type { Ledger } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import {
  checkVisit,
  type Problem,
  readValue,
  sanitizeNumericInput,
  today,
  warningsOf,
} from "../../lib/visitForm";
import type { useAction } from "../action";
import { stepsOf } from "../actionSteps";
import { type IndexerSource, readLedger } from "../chain/indexer";
import ActionStatus from "../components/ActionStatus";
import QrScanner from "../components/QrScanner";
import VisitCopyPanel from "../components/VisitCopyPanel";
import {
  FORM_FIELDS,
  FORM_LIMITS,
  labValuesOf,
  latestVisitFor,
  returningPatientsOf,
  visitFieldLabel,
  visitProblemText,
} from "../components/VisitForm";
import { type ProdKey, useProdT } from "../i18n";
import { inspectorItems } from "../inspectorItems";
import { parseQrPayload } from "../qrRouter";
import {
  DISPENSER_VAULT_KEY,
  decryptRequestPack,
  type EncryptedRequestPack,
  inspectRequestPack,
  nextAvailableCode,
  type RequestPack,
  type StoredDispenserPack,
  verifyRequestPackOnLedger,
} from "../requestPack";
import type { Prover, Settings } from "../settings";
import { useVaultEntry } from "../store";
import Chip from "../ui/Chip";
import { DetailPanel, DetailSection, ViewLayout } from "../ui/DetailPanel";
import Disclosure from "../ui/Disclosure";
import { ItemRow, ItemSection } from "../ui/ItemList";
import PrimaryButton from "../ui/PrimaryButton";
import QrTile from "../ui/QrTile";
import Segmented from "../ui/Segmented";
import StatusPill from "../ui/StatusPill";
import Timeline from "../ui/Timeline";
import { fromHex, toHex } from "../vault";
import { commitmentHex, parsePatientCard } from "../visitCopy";
import type { Connection } from "../wallet";
import {
  type ConstantsData,
  createDraft,
  type DoctorData,
  draftToVisitInput,
  findActiveDraftByCard,
  isPartialDraft,
  type LabsData,
  nextPatientLocalId,
  nextStageAfter,
  nextTicketId,
  STATION_ROLES,
  type StationRole,
  TRIAGE_PRIORITIES,
  type TriageData,
  type TriagePriority,
  type VisitDraft,
} from "./drafts";
import { ClinicHubClient, type HubStaffSummary } from "./lanDraftStore";
import {
  canEditSection,
  canRecordVisit,
  canUseDispenser,
  canViewSection,
  stripDraftForRole,
} from "./permissions";
import {
  createStaffAccount,
  MIN_PIN_LENGTH,
  STAFF_VAULT_KEY,
  type StaffAccount,
  verifyStaffPin,
} from "./staff";
import "./stations.css";

type ActionHandle = ReturnType<typeof useAction>;

export type StationsWorkspaceProps = {
  readonly settings: Settings;
  readonly site: string;
  readonly clinicId: Uint8Array | null;
  readonly clinicSecret: Uint8Array | null;
  readonly registered: boolean;
  readonly connection: Connection | null;
  readonly readUrl: IndexerSource | null;
  readonly ledger: Ledger | null;
  readonly prover: Prover;
  readonly setProver: (p: Prover) => void;
  readonly action: ActionHandle;
  readonly visits: readonly VisitBundle[];
  readonly visitKeys: Record<string, string> | null;
  readonly givenSet: ReadonlySet<string>;
  readonly drafts: readonly VisitDraft[];
  readonly onDraftsChange: (next: VisitDraft[]) => Promise<void>;
  readonly onMarkGiven: (bundle: VisitBundle, yes: boolean) => Promise<void>;
  readonly onVisitRecorded: (bundle: VisitBundle, encPub: string | null) => Promise<void>;
  readonly onRefreshLedger: () => void;
};

const CONSTANTS_FIELDS = FORM_FIELDS.filter((f) => f.group === "triage");
const LAB_FIELDS = FORM_FIELDS.filter((f) => f.group === "labs");

export default function StationsWorkspace({
  settings,
  site,
  clinicId,
  clinicSecret,
  registered,
  connection,
  readUrl,
  ledger,
  prover,
  setProver,
  action,
  visits,
  visitKeys,
  givenSet,
  drafts: vaultDrafts,
  onDraftsChange: setVaultDrafts,
  onMarkGiven,
  onVisitRecorded,
  onRefreshLedger,
}: StationsWorkspaceProps) {
  const { t, lang } = useProdT();
  const [staffAccounts, setStaffAccounts] = useVaultEntry<StaffAccount[]>(STAFF_VAULT_KEY);
  const [dispenserPacks, setDispenserPacks] =
    useVaultEntry<StoredDispenserPack[]>(DISPENSER_VAULT_KEY);

  // Optional Clinic LAN Hub sync state
  const [hubOpen, setHubOpen] = useState(false);
  const [hubUrlInput, setHubUrlInput] = useState("http://127.0.0.1:8791");
  const [hubClient, setHubClient] = useState<ClinicHubClient | null>(null);
  const [hubSite, setHubSite] = useState<string | null>(null);
  const [hubStaff, setHubStaff] = useState<HubStaffSummary[]>([]);
  const [hubToken, setHubToken] = useState<string | null>(null);
  const [hubDrafts, setHubDrafts] = useState<VisitDraft[]>([]);
  const [hubError, setHubError] = useState<string | null>(null);

  // Active station and staff login state
  const [openStation, setOpenStation] = useState<StationRole>("welcome");
  const [signedIn, setSignedIn] = useState<{ id: string; name: string; role: StationRole } | null>(
    null,
  );
  const [manageStaff, setManageStaff] = useState(false);
  const [loginStaffId, setLoginStaffId] = useState("");
  const [loginPin, setLoginPin] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffRole, setNewStaffRole] = useState<StationRole>("welcome");
  const [newStaffPin, setNewStaffPin] = useState("");
  const [staffError, setStaffError] = useState<string | null>(null);

  // Selected draft & scanning state
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [scanningQueue, setScanningQueue] = useState(false);
  const [scanMessage, setScanMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    key: ProdKey;
    vars?: Record<string, string | number>;
  } | null>(null);

  // Welcome desk Check-in form state
  const [checkInCard, setCheckInCard] = useState("");
  const [checkInLocalId, setCheckInLocalId] = useState(() =>
    nextPatientLocalId(
      [
        ...visits.map((v) => v.visit.patient.syntheticId),
        ...vaultDrafts.flatMap((d) => [d.id, d.checkIn.localId]),
      ],
      site || "Aquin",
    ),
  );
  const [checkInLocalIdEdited, setCheckInLocalIdEdited] = useState(false);
  const [checkInAge, setCheckInAge] = useState("");
  const [checkInSex, setCheckInSex] = useState("");
  const [checkInLanguage, setCheckInLanguage] = useState("");
  const [checkInDate, setCheckInDate] = useState(today);
  const [scanningCheckIn, setScanningCheckIn] = useState(false);
  const [checkInError, setCheckInError] = useState<string | null>(null);

  // Dispenser state
  const [dispenserNote, setDispenserNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pendingEncryptedPack, setPendingEncryptedPack] = useState<EncryptedRequestPack | null>(
    null,
  );
  const [packPassphrase, setPackPassphrase] = useState("");
  const [packUnlocking, setPackUnlocking] = useState(false);

  // Active station form buffers (synced whenever selected draft changes)
  const [constantsForm, setConstantsForm] = useState<ConstantsData>({
    heartRate: "",
    oxygen: "",
    respiratoryRate: "",
    systolic: "",
    diastolic: "",
    temperatureC: "",
    bmi: "",
  });
  const [triageForm, setTriageForm] = useState<TriageData>({
    priority: "",
    chiefComplaint: "",
    notes: "",
    skipLabs: false,
  });
  const [labsForm, setLabsForm] = useState<LabsData>({
    hematocrit: "",
    glucose: "",
    hdl: "",
    ldl: "",
    hemoglobin: "",
    creatinine: "",
    partial: false,
  });
  const [doctorForm, setDoctorForm] = useState<DoctorData>({
    ecg: "",
    otoscope: "",
    clinicalNotes: "",
  });
  const [doctorProblems, setDoctorProblems] = useState<Record<string, Problem>>({});
  const [reviewingDraftId, setReviewingDraftId] = useState<string | null>(null);
  const [recordedBundle, setRecordedBundle] = useState<{
    bundle: VisitBundle;
    encPub: string | null;
  } | null>(null);

  const usingHub = hubClient !== null;
  const staffList = usingHub ? hubStaff : (staffAccounts ?? []);
  // Keep the setup panel open while an admin configures initial accounts; once closed or locked,
  // the PIN gate engages immediately and renders no staff-management controls.
  const pinGateRequired = staffList.length > 0 && signedIn === null && !manageStaff;
  const activeRole: StationRole = signedIn ? signedIn.role : openStation;
  const activeStaffName = signedIn ? signedIn.name : t(`station.${activeRole}`);

  const rawDrafts = usingHub ? hubDrafts : (vaultDrafts ?? []);
  const drafts = rawDrafts.map((d) => stripDraftForRole(d, activeRole));
  const selectedDraft = drafts.find((d) => d.id === selectedDraftId) ?? null;
  const selectedDraftKey = selectedDraft ? `${selectedDraft.id}:${activeRole}` : "";

  // Synchronize station form buffers only when switching to a different draft or station role.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by selectedDraftKey so edits don't reset form buffers.
  useEffect(() => {
    if (!selectedDraft) return;
    setConstantsForm({ ...selectedDraft.constants });
    setTriageForm({ ...selectedDraft.triage });
    setLabsForm({ ...selectedDraft.labs });
    setDoctorForm({ ...selectedDraft.doctor });
    setDoctorProblems({});
    setReviewingDraftId(null);
  }, [selectedDraftKey]);

  // Keep default login staff selection valid
  useEffect(() => {
    if (staffList.length > 0 && !staffList.some((s) => s.id === loginStaffId)) {
      setLoginStaffId(staffList[0]?.id ?? "");
    }
  }, [staffList, loginStaffId]);

  // Idle auto-lock when signed in with a staff PIN (15 minutes).
  useEffect(() => {
    if (!signedIn) return;
    const lockStation = () => {
      setSignedIn(null);
      setManageStaff(false);
      setSelectedDraftId(null);
    };
    let timer = window.setTimeout(lockStation, 15 * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lockStation, 15 * 60_000);
    };
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
    };
  }, [signedIn]);

  const persistDraft = async (next: VisitDraft) => {
    if (usingHub && hubClient && hubToken) {
      const updated = await hubClient.draftStore(hubToken).save(next);
      setHubDrafts(updated);
      return updated;
    }
    const existing = vaultDrafts ?? [];
    const idx = existing.findIndex((d) => d.id === next.id);
    // Preserve sections from other stations that were redacted from this role's view.
    const merged: VisitDraft =
      idx >= 0 && existing[idx]
        ? {
            ...existing[idx],
            stage: next.stage,
            updatedAt: next.updatedAt,
            checkIn: canEditSection(activeRole, "checkIn") ? next.checkIn : existing[idx].checkIn,
            constants: canEditSection(activeRole, "constants")
              ? next.constants
              : existing[idx].constants,
            triage: canEditSection(activeRole, "triage") ? next.triage : existing[idx].triage,
            labs: canEditSection(activeRole, "labs") ? next.labs : existing[idx].labs,
            doctor: canEditSection(activeRole, "doctor") ? next.doctor : existing[idx].doctor,
            stamps: { ...existing[idx].stamps, ...next.stamps },
            ...(next.commitmentHex ? { commitmentHex: next.commitmentHex } : {}),
          }
        : next;
    const updated =
      idx >= 0
        ? [...existing.slice(0, idx), merged, ...existing.slice(idx + 1)]
        : [...existing, merged];
    await setVaultDrafts(updated);
    return updated;
  };

  const refreshHubDrafts = async (client: ClinicHubClient, token: string) => {
    try {
      const list = await client.draftStore(token).list();
      setHubDrafts(list);
      setHubError(null);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : String(err));
    }
  };

  const connectHub = async (e: FormEvent) => {
    e.preventDefault();
    setHubError(null);
    try {
      const client = new ClinicHubClient(hubUrlInput.trim());
      const st = await client.status();
      const { staff } = await client.staffList();
      setHubClient(client);
      setHubSite(st.site);
      setHubStaff(staff);
      setSignedIn(null);
      setManageStaff(false);
      setHubToken(null);
      setHubDrafts([]);
      setSelectedDraftId(null);
    } catch (err) {
      setHubError(t("hub.error", { detail: err instanceof Error ? err.message : String(err) }));
    }
  };

  const disconnectHub = () => {
    if (hubClient && hubToken) void hubClient.logout(hubToken).catch(() => {});
    setHubClient(null);
    setHubSite(null);
    setHubStaff([]);
    setHubToken(null);
    setHubDrafts([]);
    setSignedIn(null);
    setManageStaff(false);
    setHubError(null);
  };

  const handleStaffLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    if (usingHub && hubClient) {
      try {
        const session = await hubClient.login(loginStaffId, loginPin);
        setHubToken(session.token);
        setSignedIn(session.staff);
        setOpenStation(session.staff.role);
        setLoginPin("");
        setSelectedDraftId(null);
        await refreshHubDrafts(hubClient, session.token);
      } catch {
        setLoginError(t("staff.login.wrong"));
      }
      return;
    }
    const account = (staffAccounts ?? []).find((s) => s.id === loginStaffId);
    if (!account) return setLoginError(t("staff.login.wrong"));
    const ok = await verifyStaffPin(account, loginPin);
    if (!ok) return setLoginError(t("staff.login.wrong"));
    setSignedIn({ id: account.id, name: account.name, role: account.role });
    setOpenStation(account.role);
    setLoginPin("");
    setSelectedDraftId(null);
  };

  const handleAddStaff = async (e: FormEvent) => {
    e.preventDefault();
    setStaffError(null);
    if (newStaffName.trim() === "" || newStaffPin.trim().length < MIN_PIN_LENGTH) {
      setStaffError(t("staff.add.error"));
      return;
    }
    try {
      if (usingHub && hubClient) {
        const { staff } = await hubClient.createStaff(
          { name: newStaffName.trim(), role: newStaffRole, pin: newStaffPin.trim() },
          hubToken,
        );
        setHubStaff((prev) => [...prev, staff]);
      } else {
        const account = await createStaffAccount({
          name: newStaffName.trim(),
          role: newStaffRole,
          pin: newStaffPin.trim(),
        });
        await setStaffAccounts([...(staffAccounts ?? []), account]);
      }
      setNewStaffName("");
      setNewStaffPin("");
    } catch {
      setStaffError(t("staff.add.error"));
    }
  };

  const handleRemoveStaff = async (id: string) => {
    if (usingHub) return;
    const next = (staffAccounts ?? []).filter((s) => s.id !== id);
    await setStaffAccounts(next);
    if (signedIn?.id === id) setSignedIn(null);
  };

  const stampNow = () => ({
    staffName: activeStaffName,
    role: activeRole,
    updatedAt: new Date().toISOString(),
  });

  // --- Welcome desk check-in ---
  const returningPatients = returningPatientsOf(visits, visitKeys);
  const suggestedLocalId = nextPatientLocalId(
    [
      ...visits.map((v) => v.visit.patient.syntheticId),
      ...rawDrafts.flatMap((d) => [d.id, d.checkIn.localId]),
    ],
    hubSite || site || "Aquin",
  );

  // Keep Clinic's patient ID prefilled with the next sequential ID until staff edit it or pick a returning patient.
  useEffect(() => {
    if (!checkInLocalIdEdited) setCheckInLocalId(suggestedLocalId);
  }, [checkInLocalIdEdited, suggestedLocalId]);

  const pickReturning = (ref: string) => {
    const found = returningPatients.find((p) => p.patientRef === ref);
    if (!found) {
      setCheckInCard("");
      setCheckInLocalIdEdited(false);
      setCheckInLocalId(suggestedLocalId);
      setCheckInAge("");
      setCheckInSex("");
      setCheckInLanguage("");
      return;
    }
    setCheckInCard(found.card);
    setCheckInLocalIdEdited(true);
    setCheckInLocalId(found.localId);
    setCheckInAge(String(found.age));
    setCheckInSex(found.sex);
    setCheckInLanguage(found.language);
  };

  const submitCheckIn = async () => {
    setCheckInError(null);
    setStatusMessage(null);
    const parsed = parseQrPayload(checkInCard, "patientCard");
    const rawCard = parsed.kind === "patientCard" ? parsed.raw : checkInCard.trim();
    if (!parsePatientCard(rawCard)) {
      setCheckInError(t("problem.patientRef"));
      return;
    }
    const ticket = nextTicketId(rawDrafts, hubSite || site || "Aquin");
    const created = createDraft({
      id: ticket,
      patientCard: rawCard,
      checkIn: {
        localId: checkInLocalId.trim() || suggestedLocalId,
        age: checkInAge.trim(),
        sex: checkInSex,
        language: checkInLanguage,
        visitDate: checkInDate || today(),
      },
      stamp: stampNow(),
    });
    if (!created) {
      setCheckInError(t("problem.patientRef"));
      return;
    }
    await persistDraft(created);
    setCheckInCard("");
    setCheckInLocalIdEdited(false);
    setCheckInAge("");
    setCheckInSex("");
    setCheckInLanguage("");
    setStatusMessage({ key: "station.checkIn.created", vars: { ticket: created.id } });
  };

  const handleCheckIn = async (e: FormEvent) => {
    e.preventDefault();
    await submitCheckIn();
  };

  // --- Re-scan patient QR to open their active draft ---
  const handleQueueScan = (text: string) => {
    setScanningQueue(false);
    const parsed = parseQrPayload(text, "patientCard");
    const raw = parsed.kind === "patientCard" ? parsed.raw : text.trim();
    const found = findActiveDraftByCard(drafts, raw);
    if (!found) {
      setScanMessage({ ok: false, text: t("station.scanNotFound") });
      return;
    }
    setSelectedDraftId(found.id);
    setScanMessage({ ok: true, text: t("station.scanMatched", { ticket: found.id }) });
  };

  // --- Save station sections ---
  const saveNurse = async (advance: boolean) => {
    if (!selectedDraft || !canEditSection(activeRole, "constants")) return;
    const next: VisitDraft = {
      ...selectedDraft,
      stage: advance ? nextStageAfter("nurse") : "nurse",
      updatedAt: new Date().toISOString(),
      constants: { ...constantsForm },
      stamps: { ...selectedDraft.stamps, nurse: stampNow() },
    };
    await persistDraft(next);
    setStatusMessage({ key: "station.saved" });
    if (advance) setSelectedDraftId(null);
  };

  const saveTriage = async () => {
    if (!selectedDraft || !canEditSection(activeRole, "triage")) return;
    const next: VisitDraft = {
      ...selectedDraft,
      stage: nextStageAfter("triage", triageForm.skipLabs),
      updatedAt: new Date().toISOString(),
      triage: { ...triageForm },
      stamps: { ...selectedDraft.stamps, triage: stampNow() },
    };
    await persistDraft(next);
    setStatusMessage({ key: "station.saved" });
    setSelectedDraftId(null);
  };

  const saveLabs = async (advance: boolean) => {
    if (!selectedDraft || !canEditSection(activeRole, "labs")) return;
    const next: VisitDraft = {
      ...selectedDraft,
      stage: advance ? nextStageAfter("labs") : "labs",
      updatedAt: new Date().toISOString(),
      labs: { ...labsForm, partial: !advance },
      stamps: { ...selectedDraft.stamps, labs: stampNow() },
    };
    await persistDraft(next);
    setStatusMessage({ key: "station.saved" });
    if (advance) setSelectedDraftId(null);
  };

  const saveDoctorDraft = async () => {
    if (!selectedDraft || !canEditSection(activeRole, "doctor")) return;
    const next: VisitDraft = {
      ...selectedDraft,
      updatedAt: new Date().toISOString(),
      doctor: { ...doctorForm },
      stamps: { ...selectedDraft.stamps, doctor: stampNow() },
    };
    await persistDraft(next);
    setStatusMessage({ key: "station.saved" });
  };

  const reviewDoctorDraft = async () => {
    if (!selectedDraft || !canRecordVisit(activeRole)) return;
    const updated: VisitDraft = {
      ...selectedDraft,
      updatedAt: new Date().toISOString(),
      doctor: { ...doctorForm },
      stamps: { ...selectedDraft.stamps, doctor: stampNow() },
    };
    await persistDraft(updated);
    const input = draftToVisitInput(updated);
    const found = checkVisit(input, updated.patientCard, FORM_FIELDS, FORM_LIMITS);
    setDoctorProblems(found);
    if (Object.keys(found).length === 0) {
      setReviewingDraftId(updated.id);
    } else {
      setReviewingDraftId(null);
    }
  };

  const recordDoctorDraft = async () => {
    if (
      !selectedDraft ||
      !canRecordVisit(activeRole) ||
      !clinicId ||
      !clinicSecret ||
      !connection ||
      !readUrl
    ) {
      return;
    }
    const updated: VisitDraft = {
      ...selectedDraft,
      updatedAt: new Date().toISOString(),
      doctor: { ...doctorForm },
      stamps: { ...selectedDraft.stamps, doctor: stampNow() },
    };
    const input = draftToVisitInput(updated);
    let visit: ReturnType<typeof visitFromInput>;
    try {
      visit = visitFromInput(input, site as Parameters<typeof visitFromInput>[1]);
    } catch (err) {
      if (err instanceof EntryError) {
        setDoctorProblems({ [err.field]: err.problem as Problem });
        setReviewingDraftId(null);
        return;
      }
      throw err;
    }
    const card = parsePatientCard(updated.patientCard);
    if (!card) return;
    const patient = fromHex(card.patientRef);
    const bundle = newBundle(visit, clinicId, patient, (n) =>
      crypto.getRandomValues(new Uint8Array(n)),
    );
    const leaf = commitmentOf(bundle);
    const done = await action.run(
      {
        circuit: "recordVisit",
        args: [patient, toRecord(visit), fromHex(bundle.salt)],
        privateState: { secretKey: clinicSecret, visit: null },
        landing: { kind: "visit", leaf: toHex(leaf) },
        subject: visit.patient.syntheticId,
      },
      { settings, connection, prover, readUrl },
    );
    if (done) {
      const hex = commitmentHex(bundle);
      await persistDraft({ ...updated, stage: "recorded", commitmentHex: hex });
      await onVisitRecorded(bundle, card.encPub);
      setRecordedBundle({ bundle, encPub: card.encPub });
      setReviewingDraftId(null);
      onRefreshLedger();
    }
  };

  // --- Welcome desk Researcher QR Dispenser ---
  const answeredCodes = new Set<string>();
  const verifiedCodes = new Set<string>();
  if (ledger) {
    for (const pack of dispenserPacks ?? []) {
      const check = verifyRequestPackOnLedger(pack, ledger);
      for (const c of check.answeredCodes) answeredCodes.add(c);
      if (check.studyOnLedger) {
        for (const c of check.verifiedCodes) verifiedCodes.add(c);
      }
    }
  }

  const acceptAndStorePack = async (parsed: RequestPack) => {
    let liveLedger = ledger;
    if (readUrl) {
      try {
        liveLedger = await readLedger(readUrl, settings.contractAddress);
      } catch {
        // Offline or unreachable: fall back to the most recent cached ledger if any.
      }
    }
    let verifiedOnLedger = false;
    if (liveLedger) {
      const check = verifyRequestPackOnLedger(parsed, liveLedger);
      if (!check.studyOnLedger) {
        setDispenserNote({ ok: false, text: t("dispenser.rejectedStudy") });
        return;
      }
      if (check.unverifiedCodes.length > 0) {
        setDispenserNote({
          ok: false,
          text: t("dispenser.rejectedUnaccredited", { count: check.unverifiedCodes.length }),
        });
        return;
      }
      verifiedOnLedger = true;
    }
    const stored: StoredDispenserPack = {
      id: `${parsed.study.slice(0, 8)}-${Date.now()}`,
      study: parsed.study,
      studyName: parsed.studyName,
      importedAt: new Date().toISOString(),
      codes: parsed.codes,
      dispensed: [],
      verifiedOnLedger,
    };
    const next = [stored, ...(dispenserPacks ?? [])];
    await setDispenserPacks(next);
    onRefreshLedger();
    setDispenserNote({
      ok: true,
      text: verifiedOnLedger
        ? t("dispenser.importedVerified", { count: parsed.codes.length, study: parsed.studyName })
        : `${t("dispenser.imported", { count: parsed.codes.length, study: parsed.studyName })} ${t("dispenser.unverifiedOffline")}`,
    });
  };

  const importPackFile = async (file: File | undefined) => {
    if (!file) return;
    setDispenserNote(null);
    setPendingEncryptedPack(null);
    setPackPassphrase("");
    const inspected = inspectRequestPack(await file.text());
    if (!inspected) {
      setDispenserNote({ ok: false, text: t("dispenser.invalid") });
      return;
    }
    if (inspected.kind === "encrypted") {
      setPendingEncryptedPack(inspected.envelope);
      setDispenserNote({ ok: true, text: t("dispenser.passphrasePrompt") });
      return;
    }
    await acceptAndStorePack(inspected.pack);
  };

  const unlockEncryptedPack = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingEncryptedPack || packPassphrase.trim() === "") return;
    setPackUnlocking(true);
    setDispenserNote(null);
    try {
      const decrypted = await decryptRequestPack(pendingEncryptedPack, packPassphrase.trim());
      if (!decrypted) {
        setDispenserNote({ ok: false, text: t("dispenser.wrongPassphrase") });
        return;
      }
      setPendingEncryptedPack(null);
      setPackPassphrase("");
      await acceptAndStorePack(decrypted);
    } finally {
      setPackUnlocking(false);
    }
  };

  const advanceDispenser = async (pack: StoredDispenserPack, code: string) => {
    const next = (dispenserPacks ?? []).map((p) =>
      p.id === pack.id ? { ...p, dispensed: [...p.dispensed, code] } : p,
    );
    await setDispenserPacks(next);
  };

  // Queue counts per station
  const activeDrafts = drafts.filter((d) => d.stage !== "recorded");
  const countByRole: Record<StationRole, number> = {
    welcome: visits.filter((v) => !givenSet.has(commitmentHex(v))).length,
    nurse: activeDrafts.filter((d) => d.stage === "nurse").length,
    triage: activeDrafts.filter((d) => d.stage === "triage").length,
    labs: activeDrafts.filter((d) => d.stage === "labs").length,
    doctor: activeDrafts.filter((d) => d.stage === "doctor").length,
  };
  const stationQueue = activeDrafts.filter((d) => d.stage === activeRole);
  const steps = stepsOf(action, { prover, payer: "own" }, t);

  const canRecordOnChain = Boolean(
    clinicId && clinicSecret && registered && connection && canRecordVisit(activeRole),
  );

  // Format helper for read-only values
  const num = (n: number) =>
    new Intl.NumberFormat(lang, { maximumFractionDigits: 2, useGrouping: false }).format(n);

  const renderConstantsSummary = (draft: VisitDraft) => {
    if (!canViewSection(activeRole, "constants")) {
      return <p className="muted">{t("station.restricted")}</p>;
    }
    const input = draftToVisitInput(draft);
    const warns = warningsOf(input, CONSTANTS_FIELDS);
    const specOf = (key: string) => CONSTANTS_FIELDS.find((f) => f.key === key);
    const fmt = (key: keyof ConstantsData) => {
      const f = specOf(key);
      if (!f) return "—";
      const r = readValue(draft.constants[key] ?? "", f);
      return r.value === null ? "—" : `${num(r.value)} ${f.unit}`;
    };
    const sysSpec = specOf("systolic");
    const diaSpec = specOf("diastolic");
    const sys = sysSpec ? readValue(draft.constants.systolic ?? "", sysSpec).value : null;
    const dia = diaSpec ? readValue(draft.constants.diastolic ?? "", diaSpec).value : null;
    const bpText =
      sys !== null && dia !== null ? `${num(sys)}/${num(dia)} ${sysSpec?.unit ?? "mmHg"}` : "—";
    return (
      <>
        <dl className="station-metrics">
          <div>
            <dt>{t("field.heartRate")}</dt>
            <dd>{fmt("heartRate")}</dd>
          </div>
          <div>
            <dt>{t("field.oxygen")}</dt>
            <dd>{fmt("oxygen")}</dd>
          </div>
          <div>
            <dt>{t("field.respiratoryRate")}</dt>
            <dd>{fmt("respiratoryRate")}</dd>
          </div>
          <div>
            <dt>{t("station.bp")}</dt>
            <dd>{bpText}</dd>
          </div>
          <div>
            <dt>{t("field.temperatureC")}</dt>
            <dd>{fmt("temperatureC")}</dd>
          </div>
          <div>
            <dt>{t("field.bmi")}</dt>
            <dd>{fmt("bmi")}</dd>
          </div>
        </dl>
        {warns.length > 0 && (
          <ul className="warnings" aria-label={t("visit.warnings")}>
            {warns.map((w) => (
              <li key={`${w.field}-${w.kind}`}>
                {w.kind === "diastolic"
                  ? t("warn.diastolic")
                  : t("warn.unusual", {
                      field: t(`field.${w.field}` as ProdKey),
                      min: num(w.spec?.warnMin ?? 0),
                      max: num(w.spec?.warnMax ?? 0),
                      unit: w.spec?.unit ?? "",
                    })}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  };

  const renderAuditStamps = (draft: VisitDraft) => {
    const entries = Object.values(draft.stamps);
    if (entries.length === 0) return null;
    return (
      <DetailSection title={t("station.audit.title")}>
        <div className={activeRole === "welcome" ? "station-audit-row" : undefined}>
          <ul className="station-audit-inline" data-testid="station-audit">
            {entries.map((s) => {
              const label = t("station.audit.entry", {
                station: t(`station.${s.role}`),
                name: s.staffName,
              });
              return (
                <li key={s.role} className="station-audit-pill" title={label}>
                  <span className="visually-hidden">{t(`station.${s.role}`)}: </span>
                  {s.staffName}
                </li>
              );
            })}
          </ul>
          {activeRole === "welcome" && (
            <p className="station-audit-note">{t("station.restricted")}</p>
          )}
        </div>
      </DetailSection>
    );
  };

  // --- Staff Login Gate when station PIN accounts are configured ---
  if (pinGateRequired) {
    return (
      <div className="staff-gate" data-testid="staff-login-gate">
        <h2 className="heading">{t("staff.login.title")}</h2>
        <p className="hint">{t("staff.hint")}</p>
        <form onSubmit={(e) => void handleStaffLogin(e)} noValidate>
          <div className="field">
            <label htmlFor="staff-login-who">{t("staff.login.who")}</label>
            <select
              id="staff-login-who"
              value={loginStaffId}
              onChange={(e) => setLoginStaffId(e.target.value)}
            >
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {`${s.name} — ${t(`station.${s.role}`)}`}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="staff-login-pin">{t("staff.login.pin")}</label>
            <input
              id="staff-login-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={loginPin}
              onChange={(e) => setLoginPin(sanitizeNumericInput(e.target.value, 0))}
            />
          </div>
          <button type="submit" className="button button--primary">
            {t("staff.login.submit")}
          </button>
          {loginError && (
            <p className="status status--error" role="alert">
              {loginError}
            </p>
          )}
        </form>
      </div>
    );
  }

  // --- Right-hand Detail Panel for the active draft ---
  let detailPanel: ReactNode = null;
  if (selectedDraft) {
    const isReviewing = reviewingDraftId === selectedDraft.id;
    const isRecordedNow =
      recordedBundle &&
      selectedDraft.commitmentHex &&
      commitmentHex(recordedBundle.bundle) === selectedDraft.commitmentHex;
    const showDoctorSignoffTop =
      activeRole === "doctor" &&
      Boolean(
        steps ||
          action.stage ||
          action.failure ||
          action.result ||
          (isReviewing && canRecordVisit(activeRole)) ||
          (isRecordedNow && recordedBundle),
      );

    detailPanel = (
      <DetailPanel
        title={`${selectedDraft.checkIn.localId || selectedDraft.id} · ${t(`station.stage.${selectedDraft.stage}`)}`}
        subtitle={selectedDraft.checkIn.visitDate}
        onClose={() => {
          setSelectedDraftId(null);
          setReviewingDraftId(null);
        }}
        focusOnOpen
      >
        {showDoctorSignoffTop && (
          <div className="station-signoff-top" data-testid="doctor-signoff-top">
            {steps && (
              <DetailSection title={t("ui.timeline")}>
                <Timeline steps={steps} label={t("steps.label")} announce={false} />
              </DetailSection>
            )}
            <ActionStatus {...action} network={settings.networkId} />

            {isReviewing && canRecordVisit(activeRole) && (
              <section
                className="station-commit-box"
                aria-label={t("clinic.review")}
                data-testid="doctor-commit-box"
              >
                <div className="station-commit-box__head">
                  <span>{t("station.doctor.readyTitle")}</span>
                  <Chip kind="box">
                    {t("station.doctor.verified", { count: FORM_FIELDS.length })}
                  </Chip>
                </div>
                <p className="station-commit-box__note" role="note">
                  {t("clinic.public")}
                </p>
                <div className="station-commit-box__foot">
                  {canRecordOnChain ? (
                    <PrimaryButton disabled={action.busy} onPress={() => void recordDoctorDraft()}>
                      {t("station.doctor.finish")}
                    </PrimaryButton>
                  ) : (
                    <p className="station-commit-box__note">{t("clinic.needWallet")}</p>
                  )}
                </div>
              </section>
            )}

            {action.result && (
              <Disclosure
                publicItems={inspectorItems(action.result.disclosure.public, t)}
                privateItems={inspectorItems(action.result.disclosure.private, t)}
                transaction={{
                  id: action.result.txId,
                  bytes: action.result.bytes,
                  hex: action.result.provenHex,
                }}
              />
            )}

            {isRecordedNow && recordedBundle && (
              <DetailSection title={t("clinic.copy")}>
                <VisitCopyPanel bundle={recordedBundle.bundle} encPub={recordedBundle.encPub} />
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={givenSet.has(commitmentHex(recordedBundle.bundle))}
                    onChange={(e) => void onMarkGiven(recordedBundle.bundle, e.target.checked)}
                  />{" "}
                  {t("clinic.given")}
                </label>
              </DetailSection>
            )}
          </div>
        )}

        <dl className="station-props" aria-label={t("ui.properties")}>
          <div>
            <dt>{t("station.ticket")}</dt>
            <dd className="mono">{selectedDraft.id}</dd>
          </div>
          {canViewSection(activeRole, "triage") && selectedDraft.triage.priority ? (
            <div>
              <dt>{t("station.triage.priority")}</dt>
              <dd>{t(`station.triage.priority.${selectedDraft.triage.priority}`)}</dd>
            </div>
          ) : (
            <div>
              <dt>{t("station.shortLabel")}</dt>
              <dd>{t(`station.short.${selectedDraft.stage}`)}</dd>
            </div>
          )}
          {activeRole === "welcome" && (selectedDraft.checkIn.age || selectedDraft.checkIn.sex) ? (
            <div>
              <dt>{t("station.ageSex")}</dt>
              <dd>
                {[selectedDraft.checkIn.age, selectedDraft.checkIn.sex].filter(Boolean).join(" · ")}
              </dd>
            </div>
          ) : (
            <div>
              <dt>{t("visit.date")}</dt>
              <dd>{selectedDraft.checkIn.visitDate}</dd>
            </div>
          )}
          <div>
            <dt>{t("station.pseudonym")}</dt>
            <dd className="mono" title={selectedDraft.patientRef}>
              {`${selectedDraft.patientRef.slice(0, 8)}…`}
            </dd>
          </div>
        </dl>

        {canViewSection(activeRole, "constants") && activeRole !== "nurse" && (
          <DetailSection title={t("station.nurse")}>
            {renderConstantsSummary(selectedDraft)}
          </DetailSection>
        )}

        {canViewSection(activeRole, "triage") &&
          activeRole === "doctor" &&
          (selectedDraft.triage.chiefComplaint || selectedDraft.triage.notes) && (
            <DetailSection title={t("station.triage")}>
              <div className="station-triage-strip">
                <p>
                  {selectedDraft.triage.chiefComplaint && (
                    <strong>{selectedDraft.triage.chiefComplaint}</strong>
                  )}
                  {selectedDraft.triage.chiefComplaint && selectedDraft.triage.notes ? " — " : ""}
                  {selectedDraft.triage.notes && (
                    <span className="muted">{selectedDraft.triage.notes}</span>
                  )}
                </p>
              </div>
            </DetailSection>
          )}

        {canViewSection(activeRole, "labs") && activeRole === "doctor" && (
          <DetailSection title={t("station.labs")}>
            <dl className="station-metrics">
              {LAB_FIELDS.map((f) => {
                const raw = selectedDraft.labs[f.key as keyof Omit<LabsData, "partial">] ?? "";
                const r = readValue(raw, f);
                return (
                  <div key={f.key}>
                    <dt>{t(`field.${f.key}` as ProdKey)}</dt>
                    <dd>
                      {r.value === null ? "—" : num(r.value)} {f.unit}
                    </dd>
                  </div>
                );
              })}
            </dl>
            {(() => {
              const labWarns = warningsOf(draftToVisitInput(selectedDraft), LAB_FIELDS);
              if (labWarns.length === 0) return null;
              return (
                <ul className="warnings" aria-label={t("visit.warnings")}>
                  {labWarns.map((w) => (
                    <li key={`${w.field}-${w.kind}`}>
                      {t("warn.unusual", {
                        field: t(`field.${w.field}` as ProdKey),
                        min: num(w.spec?.warnMin ?? 0),
                        max: num(w.spec?.warnMax ?? 0),
                        unit: w.spec?.unit ?? "",
                      })}
                    </li>
                  ))}
                </ul>
              );
            })()}
          </DetailSection>
        )}

        {renderAuditStamps(selectedDraft)}
      </DetailPanel>
    );
  }

  const dispenserPack = (dispenserPacks ?? [])[0] ?? null;
  const dispenserPackCheck =
    dispenserPack && ledger ? verifyRequestPackOnLedger(dispenserPack, ledger) : null;
  const dispenserVerified =
    dispenserPackCheck !== null
      ? dispenserPackCheck.studyOnLedger && dispenserPackCheck.unverifiedCodes.length === 0
      : Boolean(dispenserPack?.verifiedOnLedger);
  const dispenserNext = dispenserPack
    ? nextAvailableCode(dispenserPack, answeredCodes, ledger ? verifiedCodes : undefined)
    : null;
  const checkInAgeProblem =
    checkInAge.trim() === ""
      ? null
      : readValue(checkInAge, { decimals: 0, min: 0, max: FORM_LIMITS.ageMax }).problem;
  const ungivenVisits = [...visits].reverse().filter((v) => !givenSet.has(commitmentHex(v)));

  return (
    <div className="stations-workspace" data-testid="stations-workspace">
      {/* Staff session & Hub toolbar */}
      <div className="station-toolbar">
        <div className="station-toolbar__group">
          {signedIn ? (
            <span data-testid="staff-chip">
              <Chip kind="ledger">
                {t("staff.signedIn", {
                  name: signedIn.name,
                  station: t(`station.${signedIn.role}`),
                })}
              </Chip>
            </span>
          ) : (
            <span className="muted" data-testid="staff-open-mode">
              {t("staff.openMode")}
            </span>
          )}
          {hubSite && <Chip kind="box">{t("hub.connected", { site: hubSite })}</Chip>}
        </div>
        <div className="station-toolbar__group">
          {signedIn && (
            <button
              type="button"
              className="bracketed"
              onClick={() => {
                setSignedIn(null);
                setManageStaff(false);
                setSelectedDraftId(null);
              }}
              data-testid="staff-switch-btn"
            >
              {t("staff.switch")}
            </button>
          )}
          {(!signedIn || signedIn.role === "doctor") && (
            <button
              type="button"
              className="link-button"
              onClick={() => setManageStaff((o) => !o)}
              data-testid="staff-manage-btn"
            >
              {t("staff.manage")}
            </button>
          )}
          <button
            type="button"
            className="link-button"
            onClick={() => setHubOpen((o) => !o)}
            data-testid="hub-toggle-btn"
          >
            {t("hub.title")}
          </button>
          <button
            type="button"
            className="bracketed"
            onClick={() => setScanningQueue((s) => !s)}
            data-testid="station-scan-patient-btn"
          >
            {t("station.scanPatient")}
          </button>
        </div>
      </div>

      {/* Quick QR scanner to jump directly to a patient's active draft */}
      {scanningQueue && (
        <div className="station-card">
          <QrScanner onText={handleQueueScan} onCancel={() => setScanningQueue(false)} />
        </div>
      )}
      {scanMessage && (
        <p
          className={scanMessage.ok ? "status" : "status status--error"}
          role={scanMessage.ok ? "status" : "alert"}
          data-testid="station-scan-status"
        >
          {scanMessage.text}
        </p>
      )}
      {statusMessage && (
        <p className="status" role="status" data-testid="station-status">
          {t(statusMessage.key, statusMessage.vars)}
        </p>
      )}

      {/* Optional Clinic LAN Hub panel */}
      {hubOpen && (
        <section className="station-card" aria-labelledby="hub-heading" data-testid="hub-panel">
          <div className="station-card__head">
            <h2 id="hub-heading" className="heading-sm">
              {t("hub.title")}
            </h2>
            {usingHub && (
              <button type="button" className="link-button" onClick={disconnectHub}>
                {t("hub.disconnect")}
              </button>
            )}
          </div>
          <p className="hint">{t("hub.hint")}</p>
          <form className="actions-row" onSubmit={(e) => void connectHub(e)}>
            <label htmlFor="hub-url-input" className="visually-hidden">
              {t("hub.url")}
            </label>
            <input
              id="hub-url-input"
              className="input--wide"
              value={hubUrlInput}
              onChange={(e) => setHubUrlInput(e.target.value)}
            />
            <button type="submit" className="bracketed">
              {t("hub.connect")}
            </button>
          </form>
          {hubError && (
            <p className="status status--error" role="alert">
              {hubError}
            </p>
          )}
        </section>
      )}

      {/* Local Staff Account Management */}
      {manageStaff && (
        <section
          className="station-card"
          aria-labelledby="staff-manage-heading"
          data-testid="staff-manage-panel"
        >
          <h2 id="staff-manage-heading" className="heading-sm">
            {t("staff.title")}
          </h2>
          <p className="hint">{t("staff.hint")}</p>
          <form className="field-grid" onSubmit={(e) => void handleAddStaff(e)} noValidate>
            <div className="field">
              <label htmlFor="new-staff-name">{t("staff.add.name")}</label>
              <input
                id="new-staff-name"
                value={newStaffName}
                onChange={(e) => setNewStaffName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-staff-role">{t("staff.add.role")}</label>
              <select
                id="new-staff-role"
                value={newStaffRole}
                onChange={(e) => setNewStaffRole(e.target.value as StationRole)}
              >
                {STATION_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`station.${r}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="new-staff-pin">{t("staff.add.pin")}</label>
              <input
                id="new-staff-pin"
                type="password"
                inputMode="numeric"
                value={newStaffPin}
                onChange={(e) => setNewStaffPin(sanitizeNumericInput(e.target.value, 0))}
              />
            </div>
            <div className="field station-staff-submit">
              <button type="submit" className="bracketed" data-testid="staff-add-submit">
                {t("staff.add.submit")}
              </button>
            </div>
          </form>
          {staffError && (
            <p className="status status--error" role="alert">
              {staffError}
            </p>
          )}
          {staffList.length === 0 ? (
            <p className="muted">{t("staff.none")}</p>
          ) : (
            <ul className="station-audit" data-testid="staff-list">
              {staffList.map((s) => (
                <li key={s.id} className="actions-row">
                  <span>
                    <strong>{s.name}</strong> — {t(`station.${s.role}`)}
                  </span>
                  {!usingHub && (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => void handleRemoveStaff(s.id)}
                    >
                      {t("staff.remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* 5-Station Switcher Tabs */}
      <ul className="station-tabs" aria-label={t("view.clinic.stations")}>
        {STATION_ROLES.map((r) => {
          const lockedOut = signedIn !== null && signedIn.role !== r;
          return (
            <li key={r}>
              <button
                type="button"
                className="station-tab"
                aria-pressed={activeRole === r}
                disabled={lockedOut}
                data-testid={`station-tab-${r}`}
                onClick={() => {
                  setOpenStation(r);
                  setSelectedDraftId(null);
                  setStatusMessage(null);
                }}
              >
                <span>{t(`station.${r}`)}</span>
                <span className="station-tab__count">{countByRole[r]}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {/* ======================== 1. WELCOME DESK ======================== */}
      {activeRole === "welcome" && (
        <div className="welcome-grid">
          <div className="welcome-col">
            {/* Step 1: Clinic ID QR for first-time patients (between Welcome desk tab and Check-in) */}
            {clinicId && (
              <details className="form-section">
                <summary className="form-section__summary">
                  <span className="form-section__title">{t("station.checkIn.clinicQr")}</span>
                </summary>
                <div className="form-section__body">
                  <QrTile
                    value={toHex(clinicId)}
                    label={t("clinic.qrLabel")}
                    caption={t("clinic.giveId")}
                  />
                </div>
              </details>
            )}

            <section className="station-card station-card--grow" aria-labelledby="checkin-heading">
              <h2 id="checkin-heading" className="heading">
                {t("station.checkIn.title")}
              </h2>
              <p className="hint">{t("station.checkIn.hint")}</p>
              <form onSubmit={(e) => void handleCheckIn(e)} noValidate>
                {returningPatients.length > 0 && (
                  <div className="field">
                    <label htmlFor="checkin-returning">{t("visit.returningPick")}</label>
                    <select
                      id="checkin-returning"
                      value={
                        returningPatients.some(
                          (p) => p.patientRef === parsePatientCard(checkInCard)?.patientRef,
                        )
                          ? (parsePatientCard(checkInCard)?.patientRef ?? "")
                          : ""
                      }
                      onChange={(e) => pickReturning(e.target.value)}
                    >
                      <option value="">— {t("visit.newPatient")} —</option>
                      {returningPatients.map((p) => (
                        <option key={p.patientRef} value={p.patientRef}>
                          {`${p.localId} · ${p.age} ${p.sex}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="checkin-card">{t("visit.pseudonym")}</label>
                  <div className="welcome-input-row">
                    <input
                      id="checkin-card"
                      className="input--wide"
                      autoComplete="off"
                      spellCheck={false}
                      value={checkInCard}
                      onChange={(e) => setCheckInCard(e.target.value)}
                    />
                    {!scanningCheckIn && (
                      <button
                        type="button"
                        className="bracketed"
                        onClick={() => setScanningCheckIn(true)}
                      >
                        {t("visit.scanCard")}
                      </button>
                    )}
                  </div>
                  {scanningCheckIn && (
                    <QrScanner
                      onText={(text) => {
                        setScanningCheckIn(false);
                        setCheckInCard(text.trim());
                      }}
                      onCancel={() => setScanningCheckIn(false)}
                    />
                  )}
                </div>

                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="checkin-localId">{t("visit.localId")}</label>
                    <input
                      id="checkin-localId"
                      placeholder={suggestedLocalId}
                      value={checkInLocalId}
                      onChange={(e) => {
                        setCheckInLocalIdEdited(true);
                        setCheckInLocalId(e.target.value);
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="checkin-age">{t("visit.age")}</label>
                    <input
                      id="checkin-age"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-invalid={checkInAgeProblem ? true : undefined}
                      aria-describedby={checkInAgeProblem ? "e-checkin-age" : undefined}
                      value={checkInAge}
                      onChange={(e) => setCheckInAge(sanitizeNumericInput(e.target.value, 0))}
                    />
                    {checkInAgeProblem && (
                      <span id="e-checkin-age" className="field__error" role="alert">
                        {visitProblemText("age", checkInAgeProblem, t, lang)}
                      </span>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="checkin-sex">{t("visit.sex")}</label>
                    <select
                      id="checkin-sex"
                      value={checkInSex}
                      onChange={(e) => setCheckInSex(e.target.value)}
                    >
                      <option value="">—</option>
                      <option value="F">{t("visit.sex.F")}</option>
                      <option value="M">{t("visit.sex.M")}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="checkin-lang">{t("visit.language")}</label>
                    <select
                      id="checkin-lang"
                      value={checkInLanguage}
                      onChange={(e) => setCheckInLanguage(e.target.value)}
                    >
                      <option value="">—</option>
                      <option value="ht">{t("visit.language.ht")}</option>
                      <option value="fr">{t("visit.language.fr")}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="checkin-date">{t("visit.date")}</label>
                    <input
                      id="checkin-date"
                      type="date"
                      value={checkInDate}
                      onChange={(e) => setCheckInDate(e.target.value)}
                    />
                  </div>
                </div>
                {checkInError && (
                  <p className="status status--error" role="alert">
                    {checkInError}
                  </p>
                )}
                <PrimaryButton onPress={() => void submitCheckIn()}>
                  {t("station.checkIn.submit")}
                </PrimaryButton>
              </form>
            </section>

            {/* Active drafts summary (least privilege: only ticket & stage) */}
            {activeDrafts.length > 0 && (
              <ItemSection title={t("station.allDrafts")} count={activeDrafts.length}>
                {activeDrafts.map((d) => (
                  <ItemRow
                    key={d.id}
                    testId="draft-row"
                    state={isPartialDraft(d) ? "partial" : "todo"}
                    title={`${d.checkIn.localId || d.id} (${d.id})`}
                    stateText={t(`station.stage.${d.stage}`)}
                    selected={selectedDraftId === d.id}
                    onSelect={() => setSelectedDraftId(selectedDraftId === d.id ? null : d.id)}
                    chips={<Chip kind="box">{t(`station.stage.${d.stage}`)}</Chip>}
                  />
                ))}
              </ItemSection>
            )}

            {/* Checkout: recorded visits whose Visit Copy QR hasn't been given yet */}
            {ungivenVisits.length > 0 && (
              <ItemSection title={t("view.clinic.give")} count={ungivenVisits.length}>
                {ungivenVisits.map((v) => (
                  <div key={commitmentHex(v)} className="station-card">
                    <p>
                      <strong>{v.visit.patient.syntheticId}</strong> · {v.visit.visitDate}
                    </p>
                    <VisitCopyPanel bundle={v} encPub={visitKeys?.[commitmentHex(v)] ?? null} />
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={givenSet.has(commitmentHex(v))}
                        onChange={(e) => void onMarkGiven(v, e.target.checked)}
                      />{" "}
                      {t("clinic.given")}
                    </label>
                  </div>
                ))}
              </ItemSection>
            )}
          </div>

          <div className="welcome-col">
            {detailPanel}

            {/* Researcher Request QR Dispenser at the Welcome Desk */}
            {canUseDispenser(activeRole) && (
              <section
                className="station-card station-card--grow"
                aria-labelledby="dispenser-heading"
                data-testid="welcome-dispenser"
              >
                <div className="welcome-dispenser__head">
                  <h2 id="dispenser-heading" className="heading">
                    {t("dispenser.title")}
                  </h2>
                  <label className="bracketed">
                    {t("dispenser.import")}
                    <input
                      type="file"
                      accept="application/json,.json"
                      className="visually-hidden"
                      data-testid="dispenser-import-input"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        void importPackFile(f);
                      }}
                    />
                  </label>
                </div>
                <p className="hint">{t("dispenser.hint")}</p>
                {dispenserNote && (
                  <p
                    className={dispenserNote.ok ? "status" : "status status--error"}
                    role={dispenserNote.ok ? "status" : "alert"}
                  >
                    {dispenserNote.text}
                  </p>
                )}
                {pendingEncryptedPack && (
                  <form
                    onSubmit={(e) => void unlockEncryptedPack(e)}
                    data-testid="dispenser-unlock-form"
                  >
                    <div className="field">
                      <label htmlFor="dispenser-pack-pass">{t("dispenser.passphraseLabel")}</label>
                      <input
                        id="dispenser-pack-pass"
                        className="input--wide"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={packPassphrase}
                        onChange={(e) => setPackPassphrase(e.target.value)}
                      />
                    </div>
                    <p className="actions-row">
                      <button
                        type="submit"
                        className="button button--primary"
                        disabled={packUnlocking || packPassphrase.trim() === ""}
                        data-testid="dispenser-unlock-submit"
                      >
                        {t("dispenser.unlock")}
                      </button>
                    </p>
                  </form>
                )}
                {!dispenserPack ? (
                  !pendingEncryptedPack && <p className="muted">{t("dispenser.empty")}</p>
                ) : dispenserPackCheck && !dispenserPackCheck.studyOnLedger ? (
                  <p className="status status--error" role="alert" data-testid="dispenser-rejected">
                    {t("dispenser.rejectedStudy")}
                  </p>
                ) : dispenserPackCheck && dispenserPackCheck.unverifiedCodes.length > 0 ? (
                  <p className="status status--error" role="alert" data-testid="dispenser-rejected">
                    {t("dispenser.rejectedUnaccredited", {
                      count: dispenserPackCheck.unverifiedCodes.length,
                    })}
                  </p>
                ) : dispenserNext?.code ? (
                  <div className="welcome-dispenser__body">
                    <div className="station-card__head">
                      <strong>{dispenserPack.studyName}</strong>
                      <span data-testid="dispenser-remaining">
                        <Chip kind="box">
                          {t("dispenser.remaining", {
                            remaining: dispenserNext.remaining,
                            total: dispenserPack.codes.length,
                          })}
                        </Chip>
                      </span>
                    </div>
                    {dispenserVerified && (
                      <p data-testid="dispenser-verified-badge">
                        <Chip kind="ledger">{t("dispenser.verified")}</Chip>
                      </p>
                    )}
                    <QrTile
                      value={dispenserNext.code}
                      label={t("dispenser.qrLabel")}
                      caption={t("dispenser.caption")}
                      testId="dispenser-qr"
                      textTestId="dispenser-code"
                    />
                    {readUrl && (
                      <p className="hint" data-testid="dispenser-autocheck">
                        {t("dispenser.autoCheck")}
                        {answeredCodes.size > 0
                          ? ` ${t("dispenser.autoChecked", { count: answeredCodes.size })}`
                          : ""}
                      </p>
                    )}
                    <p className="actions-row">
                      <button
                        type="button"
                        className="bracketed"
                        data-testid="dispenser-next-btn"
                        onClick={() =>
                          dispenserNext.code &&
                          void advanceDispenser(dispenserPack, dispenserNext.code)
                        }
                      >
                        {t("dispenser.next")}
                      </button>
                      {readUrl && (
                        <button
                          type="button"
                          className="bracketed"
                          data-testid="dispenser-refresh-btn"
                          onClick={onRefreshLedger}
                        >
                          {t("dispenser.checkNow")}
                        </button>
                      )}
                    </p>
                  </div>
                ) : (
                  <p className="notice" role="note" data-testid="dispenser-exhausted">
                    {t("dispenser.exhausted")}
                  </p>
                )}
              </section>
            )}
          </div>
        </div>
      )}

      {/* ======================== 2–5. CLINICAL STATIONS ======================== */}
      {activeRole !== "welcome" && (
        <ViewLayout panel={detailPanel}>
          <ItemSection title={t("station.queue.title")} count={stationQueue.length}>
            {stationQueue.length === 0 ? (
              <p className="muted" data-testid="station-queue-empty">
                {t("station.queue.empty")}
              </p>
            ) : (
              stationQueue.map((d) => (
                <ItemRow
                  key={d.id}
                  testId="station-draft-row"
                  state={isPartialDraft(d) ? "partial" : "todo"}
                  title={`${d.checkIn.localId || d.id} · ${d.checkIn.age || "?"} ${d.checkIn.sex || ""}`}
                  stateText={
                    isPartialDraft(d) ? t("station.partial") : t(`station.stage.${d.stage}`)
                  }
                  selected={selectedDraftId === d.id}
                  onSelect={() => setSelectedDraftId(selectedDraftId === d.id ? null : d.id)}
                  chips={
                    <>
                      <Chip mono>{d.id}</Chip>
                      {isPartialDraft(d) && <Chip kind="box">{t("station.partial")}</Chip>}
                      {canViewSection(activeRole, "triage") && d.triage.priority && (
                        <StatusPill kind={d.triage.priority === "emergency" ? "danger" : "neutral"}>
                          {t(`station.triage.priority.${d.triage.priority}`)}
                        </StatusPill>
                      )}
                    </>
                  }
                />
              ))
            )}
          </ItemSection>

          {/* 2. NURSE (CONSTANTS) FORM */}
          {activeRole === "nurse" && selectedDraft && (
            <section
              className="station-card station-card--form"
              aria-labelledby="nurse-form-heading"
            >
              <h2 id="nurse-form-heading" className="heading">
                {t("station.nurse.title")} — {selectedDraft.id}
              </h2>
              <div className="field-grid">
                {CONSTANTS_FIELDS.map((f) => {
                  const raw = constantsForm[f.key as keyof ConstantsData] ?? "";
                  const problem = raw.trim() === "" ? null : readValue(raw, f).problem;
                  return (
                    <div className="field" key={f.key}>
                      <label htmlFor={`st-${f.key}`}>
                        {t(`field.${f.key}` as ProdKey)} <span className="muted">({f.unit})</span>
                      </label>
                      <input
                        id={`st-${f.key}`}
                        inputMode={f.decimals === 0 ? "numeric" : "decimal"}
                        autoComplete="off"
                        aria-invalid={problem ? true : undefined}
                        aria-describedby={problem ? `e-st-${f.key}` : undefined}
                        value={raw}
                        onChange={(e) =>
                          setConstantsForm((prev) => ({
                            ...prev,
                            [f.key]: sanitizeNumericInput(e.target.value, f.decimals),
                          }))
                        }
                      />
                      {problem && (
                        <span id={`e-st-${f.key}`} className="field__error" role="alert">
                          {visitProblemText(f.key, problem, t, lang)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="actions-row">
                <button
                  type="button"
                  className="bracketed"
                  data-testid="nurse-save-partial"
                  onClick={() => void saveNurse(false)}
                >
                  {t("station.nurse.savePartial")}
                </button>
                <button
                  type="button"
                  className="button button--primary"
                  data-testid="nurse-send-triage"
                  onClick={() => void saveNurse(true)}
                >
                  {t("station.nurse.send")}
                </button>
              </div>
            </section>
          )}

          {/* 3. TRIAGE FORM */}
          {activeRole === "triage" && selectedDraft && (
            <section
              className="station-card station-card--form"
              aria-labelledby="triage-form-heading"
            >
              <h2 id="triage-form-heading" className="heading">
                {t("station.triage.title")} — {selectedDraft.id}
              </h2>
              <div className="field">
                <label htmlFor="triage-priority">{t("station.triage.priority")}</label>
                <select
                  id="triage-priority"
                  value={triageForm.priority}
                  onChange={(e) =>
                    setTriageForm((prev) => ({
                      ...prev,
                      priority: e.target.value as TriagePriority | "",
                    }))
                  }
                >
                  <option value="">—</option>
                  {TRIAGE_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {t(`station.triage.priority.${p}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="triage-complaint">{t("station.triage.complaint")}</label>
                <input
                  id="triage-complaint"
                  className="input--wide"
                  value={triageForm.chiefComplaint}
                  onChange={(e) =>
                    setTriageForm((prev) => ({ ...prev, chiefComplaint: e.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="triage-notes">{t("station.triage.notes")}</label>
                <textarea
                  id="triage-notes"
                  rows={2}
                  value={triageForm.notes}
                  onChange={(e) => setTriageForm((prev) => ({ ...prev, notes: e.target.value }))}
                />
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={triageForm.skipLabs}
                  onChange={(e) =>
                    setTriageForm((prev) => ({ ...prev, skipLabs: e.target.checked }))
                  }
                />{" "}
                {t("station.triage.skipLabs")}
              </label>
              <p className="actions-row">
                <button
                  type="button"
                  className="button button--primary"
                  data-testid="triage-advance"
                  onClick={() => void saveTriage()}
                >
                  {triageForm.skipLabs
                    ? t("station.triage.sendDoctor")
                    : t("station.triage.sendLabs")}
                </button>
              </p>
            </section>
          )}

          {/* 4. LABS FORM */}
          {activeRole === "labs" && selectedDraft && (
            <section
              className="station-card station-card--form"
              aria-labelledby="labs-form-heading"
            >
              <h2 id="labs-form-heading" className="heading">
                {t("station.labs.title")} — {selectedDraft.id}
              </h2>
              {latestVisitFor(visits, selectedDraft.patientCard, today()) && (
                <div className="notice notice--form" role="status">
                  <p>{t("visit.reuseLabsHint")}</p>
                  <button
                    type="button"
                    className="bracketed"
                    onClick={() => {
                      const prev = latestVisitFor(visits, selectedDraft.patientCard, today());
                      if (!prev) return;
                      const vals = labValuesOf(prev);
                      setLabsForm((curr) => ({ ...curr, ...vals }));
                    }}
                  >
                    {t("visit.reuseLabs")}
                  </button>
                </div>
              )}
              <div className="field-grid">
                {LAB_FIELDS.map((f) => {
                  const raw = String(labsForm[f.key as keyof Omit<LabsData, "partial">] ?? "");
                  const problem = raw.trim() === "" ? null : readValue(raw, f).problem;
                  return (
                    <div className="field" key={f.key}>
                      <label htmlFor={`st-${f.key}`}>
                        {t(`field.${f.key}` as ProdKey)} <span className="muted">({f.unit})</span>
                      </label>
                      <input
                        id={`st-${f.key}`}
                        inputMode={f.decimals === 0 ? "numeric" : "decimal"}
                        autoComplete="off"
                        aria-invalid={problem ? true : undefined}
                        aria-describedby={problem ? `e-st-${f.key}` : undefined}
                        value={raw}
                        onChange={(e) =>
                          setLabsForm((prev) => ({
                            ...prev,
                            [f.key]: sanitizeNumericInput(e.target.value, f.decimals),
                          }))
                        }
                      />
                      {problem && (
                        <span id={`e-st-${f.key}`} className="field__error" role="alert">
                          {visitProblemText(f.key, problem, t, lang)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="actions-row">
                <button
                  type="button"
                  className="bracketed"
                  data-testid="labs-save-partial"
                  onClick={() => void saveLabs(false)}
                >
                  {t("station.labs.savePartial")}
                </button>
                <button
                  type="button"
                  className="button button--primary"
                  data-testid="labs-send-doctor"
                  onClick={() => void saveLabs(true)}
                >
                  {t("station.labs.send")}
                </button>
              </div>
            </section>
          )}

          {/* 5. DOCTOR FORM & SIGN-OFF */}
          {activeRole === "doctor" && selectedDraft && (
            <section
              className="station-card station-card--form"
              aria-labelledby="doctor-form-heading"
            >
              <h2 id="doctor-form-heading" className="heading">
                {t("station.doctor.title")} — {selectedDraft.id}
              </h2>
              <div className="field">
                <label htmlFor="doc-ecg">{t("visit.ecg")}</label>
                <textarea
                  id="doc-ecg"
                  rows={2}
                  value={doctorForm.ecg}
                  onChange={(e) => setDoctorForm((prev) => ({ ...prev, ecg: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="doc-otoscope">{t("visit.otoscope")}</label>
                <textarea
                  id="doc-otoscope"
                  rows={2}
                  value={doctorForm.otoscope}
                  onChange={(e) => setDoctorForm((prev) => ({ ...prev, otoscope: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="doc-clinical">{t("station.doctor.clinicalNotes")}</label>
                <textarea
                  id="doc-clinical"
                  rows={2}
                  value={doctorForm.clinicalNotes}
                  onChange={(e) =>
                    setDoctorForm((prev) => ({ ...prev, clinicalNotes: e.target.value }))
                  }
                />
              </div>
              {Object.keys(doctorProblems).length > 0 && (
                <div className="status status--error" role="alert" data-testid="doctor-problems">
                  <p>{t("station.doctor.missingLabs")}</p>
                  <ul className="fix-list">
                    {Object.entries(doctorProblems).map(([fieldId, problem]) => (
                      <li key={fieldId}>
                        <strong>{visitFieldLabel(fieldId, t)}</strong>:{" "}
                        {visitProblemText(fieldId, problem, t, lang)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Segmented
                name="station-doctor-prover"
                label={t("prover.legend")}
                value={prover}
                onChange={setProver}
                options={settings.provers.map((p) => ({
                  value: p,
                  label: t(`prover.${p}`),
                  hint: t(`prover.${p}.hint`),
                }))}
              />
              <div className="actions-row">
                <button type="button" className="bracketed" onClick={() => void saveDoctorDraft()}>
                  {t("station.nurse.savePartial")}
                </button>
                <button
                  type="button"
                  className="button button--primary"
                  data-testid="doctor-review-btn"
                  onClick={() => void reviewDoctorDraft()}
                >
                  {t("station.doctor.review")}
                </button>
              </div>
            </section>
          )}
        </ViewLayout>
      )}
    </div>
  );
}
