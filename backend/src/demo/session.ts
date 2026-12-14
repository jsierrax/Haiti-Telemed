/**
 * The demo, step by step: a clinic records a synthetic visit, the patient consents, a researcher
 * gets a yes/no eligibility answer, and the patient withdraws consent. Each step reports what it
 * did and who learned what. The CLI and the web page both drive this class.
 *
 * Parties and their devices are simulated in one process, but each keeps its own secret and its
 * own private state; nothing private is shared except what a real party would hand over.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/ciphers/utils.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { type PrivateState, pureCircuits } from "@telesphoros/contract";
import { EntryError, type VisitInput, visitFromInput } from "../data/entry.js";
import { generateVisits, SYNTHETIC_NOTICE, type Visit } from "../data/synthetic.js";
import { type Lang, type MessageKey, type Msg, msg, render } from "../i18n/messages.js";
import { commitmentOf, newBundle, openingOf, type VisitBundle } from "../storage/bundle.js";
import { clinicKey, FolderStore } from "../storage/store.js";
import type { CallReceipt, CircuitArgs, CircuitName, Executor } from "./executor.js";

/** The study's name in English, which is also its on-chain ID. Shown translated as study.name. */
export const STUDY_NAME = "FIU diabetes study";
/** mg/dL: the usual fasting-glucose threshold for diabetes. */
export const GLUCOSE_THRESHOLD = 126;

export type PartyKey = "admin" | "hospital" | "satellite" | "patient1" | "patient2" | "researcher";
export type PatientKey = "patient1" | "patient2";
export type ClinicKey = "hospital" | "satellite";
export const CLINIC_KEYS: readonly ClinicKey[] = ["hospital", "satellite"];
export const PATIENT_KEYS: readonly PatientKey[] = ["patient1", "patient2"];

export type PartyName = PartyKey;

/** Each party's name, as a message: translated wherever it appears. */
export const PARTY: Record<PartyName, Msg> = {
  admin: msg("party.admin"),
  hospital: msg("party.hospital"),
  satellite: msg("party.satellite"),
  patient1: msg("party.patient1"),
  patient2: msg("party.patient2"),
  researcher: msg("party.researcher"),
};

/** Each party as named inside a sentence: in French, with its article ("la clinique satellite 1"). */
export const REF: Record<PartyName, Msg> = {
  admin: msg("ref.admin"),
  hospital: msg("ref.hospital"),
  satellite: msg("ref.satellite"),
  patient1: msg("ref.patient1"),
  patient2: msg("ref.patient2"),
  researcher: msg("ref.researcher"),
};

/** Each party's name in English, for logs and the end-to-end check. */
export const PARTY_LABELS = Object.fromEntries(
  Object.entries(PARTY).map(([key, label]) => [key, render(label, "en")]),
) as Record<PartyName, string>;

export const partyLabel = (party: PartyName, lang: Lang) => render(PARTY[party], lang);

/** Which synthetic visit each patient gets, and which clinic records it. */
const PATIENT_VISITS: Record<PatientKey, { index: number; clinic: ClinicKey }> = {
  patient1: { index: 0, clinic: "hospital" },
  patient2: { index: 1, clinic: "satellite" },
};

/** The clinic that records `patient`'s visit in the demo. */
export const clinicOf = (patient: PatientKey): PartyKey => PATIENT_VISITS[patient].clinic;

/** One party's view after a step: what they hold or learned. */
export type Knowledge = { party: Msg; knows: Msg[] };

/** What a step did, as messages: render it with `renderReport` in the reader's language. */
export type StepReport = {
  step: string;
  title: Msg;
  ok: boolean;
  /** What happened, in order. */
  actions: Msg[];
  /** What each party knows after the step. */
  knowledge: Knowledge[];
  /** What anyone reading the public ledger learned from this step. */
  public: Msg[];
  txIds: string[];
  /** Set when the step was refused: the contract's reason, in English, as the contract says it. */
  refusal?: string;
};

/** A step report rendered in one language, for the CLI and the web page. */
export type RenderedReport = Omit<StepReport, "title" | "actions" | "knowledge" | "public"> & {
  title: string;
  actions: string[];
  knowledge: { party: string; knows: string[] }[];
  public: string[];
};

export function renderReport(report: StepReport, lang: Lang): RenderedReport {
  const r = (m: Msg) => render(m, lang);
  return {
    ...report,
    title: r(report.title),
    actions: report.actions.map(r),
    knowledge: report.knowledge.map((k) => ({ party: r(k.party), knows: k.knows.map(r) })),
    public: report.public.map(r),
  };
}

/** The contract's refusal reasons that the demo explains. */
const REASONS = [
  "not the administrator",
  "clinic already registered",
  "study already exists",
  "the threshold must be above 0",
  "not a registered clinic",
  "no active consent for this study",
  "consent already given",
  "the record does not match a recorded visit",
  "request already answered",
  "answers for this study must use the same visit",
  "no such study",
  "no visit on this device",
  "not an approved researcher",
  "researcher already approved",
  "request already opened",
  "no request from an approved researcher",
] as const;

/** The message for one of the contract's refusal reasons, or null for an unknown one. */
export const reasonMessage = (reason: string): Msg | null =>
  (REASONS as readonly string[]).includes(reason) ? msg(`reason.${reason}` as MessageKey) : null;

/** An answer as the researcher reads it: yes or no, "other study", or null while there is none. */
export type AnswerRead = { eligible: boolean; participant: string } | "other study" | null;

export type EligibilityRequest = {
  /** The patient who answered, once one did; null while the request waits. */
  patient: PatientKey | null;
  /** The study asked about (hex study ID). */
  study: string;
  requestSecret: string;
  requestKey: string;
  at: string;
  answer: { eligible: boolean; participant: string } | null;
  refusal: string | null;
};

/** One recorded visit: where its encrypted record is, and its on-chain commitment. */
export type VisitEntry = {
  /** The record's ID in the clinic's encrypted store. */
  id: string;
  clinic: ClinicKey;
  /** The demo patient whose pseudonym was entered, or null for a pseudonym no demo patient has. */
  patient: PatientKey | null;
  /** The patient's visit pseudonym (hex), as the clinic entered it. */
  patientRef: string;
  commitment: string;
  /** When it was recorded (ISO time). */
  at: string;
};

/** What the session keeps between runs, in .demo-data/session.json. DEMO ONLY: secrets in clear. */
type SessionData = {
  notice: typeof SYNTHETIC_NOTICE;
  network: string;
  contractAddress: string | null;
  studyId: string;
  secrets: Record<PartyKey, string>;
  setupDone: boolean;
  /**
   * The administrator's own register of the clinics it registered: the ledger stores only clinic
   * IDs, can't list them, and never holds names.
   */
  clinics: { id: string; name: string; at: string }[];
  /** Every recorded visit, oldest first. */
  visits: VisitEntry[];
  requests: EligibilityRequest[];
};

const hex = bytesToHex;
const short = (h: string) => `${h.slice(0, 10)}…`;

/**
 * A saved session, brought up to date: sessions saved before visits became a list kept one visit
 * per patient, keyed by patient.
 */
/** A study's ID (32 bytes, hex) for its name: the name, padded with spaces. Names longer than 32 bytes are refused. */
export function studyIdOf(name: string): string {
  const bytes = utf8ToBytes(name);
  if (bytes.length === 0 || bytes.length > 32) throw new EntryError("studyName", "invalid");
  const padded = new Uint8Array(32).fill(0x20);
  padded.set(bytes);
  return hex(padded);
}

/** A study's name, from its ID. */
export function studyNameOf(studyHex: string): string {
  return new TextDecoder().decode(hexToBytes(studyHex)).replace(/[ \0]+$/, "");
}

/**
 * The code a researcher hands a patient for one request: the study and the request secret. The
 * patient's device needs both; only the hash of the secret ever goes on-chain.
 */
export const requestCodeOf = (r: Pick<EligibilityRequest, "study" | "requestSecret">) =>
  `tsr1.${r.study}.${r.requestSecret}`;

export function parseRequestCode(code: string): { study: string; requestSecret: string } {
  const m = code.trim().match(/^tsr1\.([0-9a-f]{64})\.([0-9a-f]{64})$/i);
  if (!m?.[1] || !m[2]) throw new EntryError("requestCode", "invalid");
  return { study: m[1].toLowerCase(), requestSecret: m[2].toLowerCase() };
}

export function migrate(
  saved: SessionData | (Omit<SessionData, "visits"> & { visits: unknown }),
): SessionData {
  const withStudies = (data: SessionData): SessionData => ({
    ...data,
    // Sessions saved before researchers were approved had no researcher secret. Their contract
    // predates openRequest too, so they need a fresh session to ask anything.
    secrets: {
      ...data.secrets,
      researcher: data.secrets.researcher ?? bytesToHex(randomBytes(32)),
    },
    clinics: data.clinics ?? [],
    requests: data.requests.map((r) => ({ ...r, study: r.study ?? data.studyId })),
  });
  if (Array.isArray(saved.visits)) {
    const data = saved as SessionData;
    return data.clinics && data.secrets.researcher && data.requests.every((r) => r.study)
      ? data
      : withStudies(data);
  }
  const old = (saved.visits ?? {}) as Record<
    string,
    { bundleId: string; commitment: string; clinic: ClinicKey }
  >;
  const visits: VisitEntry[] = Object.entries(old).map(([patient, v]) => ({
    id: v.bundleId,
    clinic: v.clinic,
    patient: patient as PatientKey,
    patientRef: "",
    commitment: v.commitment,
    at: "",
  }));
  return withStudies({ ...saved, visits } as SessionData);
}

/** Every transaction the session submitted, with its bytes, for the privacy check of the e2e run. */
export type SubmittedTx = { step: string; receipt: CallReceipt };

export class DemoSession {
  readonly submitted: SubmittedTx[] = [];
  private privateStates = new Map<PartyKey, PrivateState>();

  private constructor(
    private readonly executor: Executor,
    private readonly dir: string,
    private data: SessionData,
  ) {
    for (const key of Object.keys(data.secrets) as PartyKey[]) {
      this.privateStates.set(key, { secretKey: hexToBytes(data.secrets[key]), visit: null });
    }
  }

  /**
   * Opens the session kept in `root`/<network>: the saved one if there is one, else a new one with
   * fresh secrets. The simulator always starts fresh, since its contract lives in memory.
   */
  static async open(executor: Executor, root: string, fresh = false): Promise<DemoSession> {
    const dir = join(root, executor.network);
    const file = join(dir, "session.json");
    if (executor.network === "simulator" || fresh) rmSync(dir, { recursive: true, force: true });
    if (existsSync(file)) {
      const saved = migrate(JSON.parse(readFileSync(file, "utf8")));
      if (saved.contractAddress) {
        const session = new DemoSession(executor, dir, saved);
        await executor.connect(saved.contractAddress);
        await session.reloadPatientCopies();
        return session;
      }
    }
    mkdirSync(dir, { recursive: true });
    const secret = () => hex(randomBytes(32));
    return new DemoSession(executor, dir, {
      notice: SYNTHETIC_NOTICE,
      network: executor.network,
      contractAddress: null,
      studyId: hex(utf8ToBytes(STUDY_NAME.padEnd(32, " ").slice(0, 32))),
      secrets: {
        admin: secret(),
        hospital: secret(),
        satellite: secret(),
        patient1: secret(),
        patient2: secret(),
        researcher: secret(),
      },
      setupDone: false,
      clinics: [],
      visits: [],
      requests: [],
    });
  }

  get network() {
    return this.executor.network;
  }

  get contractAddress() {
    return this.data.contractAddress;
  }

  get isSetUp() {
    return this.data.setupDone;
  }

  hasVisit(patient: PatientKey) {
    return this.visitsOf(patient).length > 0;
  }

  /** The visits recorded for a demo patient, oldest first. */
  visitsOf(patient: PatientKey): readonly VisitEntry[] {
    return this.data.visits.filter((v) => v.patient === patient);
  }

  /** The visits a clinic recorded, oldest first. */
  visitsAt(clinic: ClinicKey): readonly VisitEntry[] {
    return this.data.visits.filter((v) => v.clinic === clinic);
  }

  private latestVisit(patient: PatientKey): VisitEntry | undefined {
    return this.visitsOf(patient).at(-1);
  }

  /** The demo patient whose visit pseudonym at `clinic` is `refHex`, if any. */
  patientByRef(refHex: string, clinic: ClinicKey): PatientKey | null {
    const ref = refHex.toLowerCase();
    return PATIENT_KEYS.find((p) => hex(this.ref(p, clinic)) === ref) ?? null;
  }

  /** A party's public identifier: a clinic's ID, or a patient's visit pseudonym (hex). */
  clinicId(clinic: ClinicKey): string {
    return hex(this.id(clinic, "clinic"));
  }

  /** The patient's visit pseudonym at `clinic`: each clinic sees a different one. */
  patientRef(patient: PatientKey, clinic: ClinicKey): string {
    return hex(this.ref(patient, clinic));
  }

  get requests(): readonly EligibilityRequest[] {
    return this.data.requests;
  }

  private save() {
    writeFileSync(join(this.dir, "session.json"), `${JSON.stringify(this.data, null, 2)}\n`);
  }

  private state(party: PartyKey): PrivateState {
    const state = this.privateStates.get(party);
    if (!state) throw new Error(`no private state for ${party}`);
    return state;
  }

  private id(party: PartyKey, kind: "admin" | "clinic" | "researcher"): Uint8Array {
    const sk = this.state(party).secretKey;
    if (kind === "admin") return pureCircuits.adminId(sk);
    return kind === "clinic" ? pureCircuits.clinicId(sk) : pureCircuits.researcherId(sk);
  }

  private ref(patient: PatientKey, clinic: ClinicKey): Uint8Array {
    return pureCircuits.patientRef(this.state(patient).secretKey, this.id(clinic, "clinic"));
  }

  /** The guided demo's study (hex study ID). */
  get demoStudy(): string {
    return this.data.studyId;
  }

  private get studyId() {
    return hexToBytes(this.data.studyId);
  }

  /** The participant pseudonym of `patient` in the demo study. */
  pseudonym(patient: PatientKey, study = this.data.studyId): string {
    return hex(pureCircuits.consentTag(this.state(patient).secretKey, hexToBytes(study)));
  }

  /** A study's name as a message: the guided demo's study is translated, others are shown as named. */
  private studyMsg(study: string): Msg | string {
    return study === this.data.studyId ? msg("study.name") : studyNameOf(study);
  }

  /** The studies on the ledger, with their rule. */
  async studies(): Promise<{ id: string; name: string; glucoseThreshold: number }[]> {
    const ledger = await this.executor.ledger();
    return [...ledger.studies].map(([id, study]) => ({
      id: hex(id),
      name: studyNameOf(hex(id)),
      glucoseThreshold: Number(study.glucoseThreshold),
    }));
  }

  /**
   * What the researcher reads on the ledger for one request: the answer under its key, if a
   * patient answered. A refused proof never reaches the ledger, so "refused" and "not answered
   * yet" look the same: both are null. An answer proved for another study than the request's is
   * "other study": it says nothing about the study the researcher asked about.
   */
  async readAnswer(request: Pick<EligibilityRequest, "requestKey" | "study">): Promise<AnswerRead> {
    const ledger = await this.executor.ledger();
    const key = hexToBytes(request.requestKey);
    if (!ledger.answers.member(key)) return null;
    const answer = ledger.answers.lookup(key);
    if (hex(answer.study) !== request.study) return "other study";
    return { eligible: answer.eligible, participant: hex(answer.participant) };
  }

  /** How many consents are active, for all studies together: the ledger can't tell them apart. */
  async activeConsents(): Promise<number> {
    return Number((await this.executor.ledger()).consents.size());
  }

  /** Each study on the ledger, and whether `patient` has active consent for it. */
  async consentsOf(patient: PatientKey) {
    const ledger = await this.executor.ledger();
    return (await this.studies()).map((study) => ({
      ...study,
      active: ledger.consents.member(hexToBytes(this.pseudonym(patient, study.id))),
    }));
  }

  /** `patient`'s copies of their visits, from their own device, oldest first. */
  patientVisits(patient: PatientKey): { entry: VisitEntry; visit: Visit }[] {
    const device = this.patientDevice(patient);
    const copies = device.list().map((id) => device.get(id));
    return this.visitsOf(patient).flatMap((entry) => {
      const copy = copies.find((b) => hex(commitmentOf(b)) === entry.commitment);
      return copy ? [{ entry, visit: copy.visit }] : [];
    });
  }

  private async run<K extends CircuitName>(
    step: string,
    party: PartyKey,
    circuit: K,
    ...args: CircuitArgs<K>
  ): Promise<string> {
    const { state, receipt } = await this.executor.call(party, this.state(party), circuit, ...args);
    this.privateStates.set(party, state);
    this.submitted.push({ step, receipt });
    return receipt.txId;
  }

  /** The clinic's encrypted store (a local folder standing in for Iagon). */
  private clinicStore(clinic: ClinicKey): FolderStore {
    return new FolderStore(
      join(this.dir, "clinics", clinic, "records"),
      clinicKey(join(this.dir, "clinics", clinic, "storage.key")),
    );
  }

  /** The patient's own device, which keeps their copy of the visit, also encrypted. */
  private patientDevice(patient: PatientKey): FolderStore {
    return new FolderStore(
      join(this.dir, "patients", patient, "device"),
      clinicKey(join(this.dir, "patients", patient, "device.key")),
    );
  }

  /** Puts each patient's copy of their latest visit back into their private state. */
  private async reloadPatientCopies() {
    for (const patient of PATIENT_KEYS) {
      const latest = this.latestVisit(patient);
      if (!latest) continue;
      const device = this.patientDevice(patient);
      const copy = device
        .list()
        .map((id) => device.get(id))
        .find((bundle) => hex(commitmentOf(bundle)) === latest.commitment);
      if (copy) this.privateStates.set(patient, { ...this.state(patient), visit: openingOf(copy) });
    }
  }

  /** The visit synthetic patient `patient` gets. */
  syntheticVisit(patient: PatientKey): Visit {
    const { index, clinic } = PATIENT_VISITS[patient];
    const visit = generateVisits(2)[index];
    if (!visit) throw new Error("no synthetic visit");
    return { ...visit, clinic: PARTY_LABELS[clinic] as Visit["clinic"] };
  }

  /** The record the clinic stored for a visit, decrypted with the clinic's key. */
  bundleOf(entry: VisitEntry): VisitBundle {
    return this.clinicStore(entry.clinic).get(entry.id);
  }

  /** The bundle the clinic stored for `patient`'s latest visit, decrypted with the clinic's key. */
  clinicBundle(patient: PatientKey): VisitBundle | null {
    const latest = this.latestVisit(patient);
    return latest ? this.bundleOf(latest) : null;
  }

  /** The encrypted bytes of `patient`'s latest visit, as a thief of the clinic's disk would see them. */
  clinicCiphertext(patient: PatientKey): Uint8Array | null {
    const latest = this.latestVisit(patient);
    return latest ? this.clinicStore(latest.clinic).raw(latest.id) : null;
  }

  // ---------- Step 0: set up ----------

  /** Deploys the contract, registers both clinics and opens the demo study. */
  async setup(): Promise<StepReport> {
    const txIds: string[] = [];
    const actions: Msg[] = [];
    if (!this.data.contractAddress) {
      this.data.contractAddress = await this.executor.deploy(
        this.state("admin"),
        this.id("admin", "admin"),
      );
      actions.push(
        msg("setup.deployed", { address: this.data.contractAddress, network: this.network }),
      );
      this.save();
    }
    if (!this.data.setupDone) {
      for (const clinic of ["hospital", "satellite"] as const) {
        txIds.push(await this.run("setup", "admin", "registerClinic", this.id(clinic, "clinic")));
        this.data.clinics.push({
          id: this.clinicId(clinic),
          name: PARTY_LABELS[clinic],
          at: new Date().toISOString(),
        });
        actions.push(msg("setup.registered", { clinic: REF[clinic] }));
      }
      txIds.push(
        await this.run("setup", "admin", "approveResearcher", this.id("researcher", "researcher")),
      );
      actions.push(msg("setup.approved", { researcher: REF.researcher }));
      txIds.push(
        await this.run("setup", "admin", "createStudy", this.studyId, BigInt(GLUCOSE_THRESHOLD)),
      );
      actions.push(msg("setup.opened", { study: msg("study.name"), threshold: GLUCOSE_THRESHOLD }));
      this.data.setupDone = true;
      this.save();
    }
    return {
      step: "setup",
      title: msg("setup.title"),
      ok: true,
      actions: actions.length ? actions : [msg("setup.already")],
      knowledge: [
        {
          party: PARTY.admin,
          knows: [
            msg("setup.knows.ownSecret"),
            msg("setup.knows.clinicIds"),
            msg("setup.knows.researcherId"),
          ],
        },
        { party: PARTY.hospital, knows: [msg("setup.knows.ownSecret")] },
        { party: PARTY.satellite, knows: [msg("setup.knows.ownSecret")] },
        { party: PARTY.researcher, knows: [msg("setup.knows.ownSecret")] },
      ],
      public: [
        msg("setup.public.admin"),
        msg("setup.public.clinics"),
        msg("setup.public.researcher"),
        msg("setup.public.study", { threshold: GLUCOSE_THRESHOLD }),
      ],
      txIds,
    };
  }

  // ---------- The administrator's page ----------

  /** The clinics the administrator registered, with the names it gave them. */
  get registeredClinics(): readonly { id: string; name: string; at: string }[] {
    if (this.data.setupDone && this.data.clinics.length === 0) {
      // A session saved before the register existed: set-up registered the two demo clinics.
      return CLINIC_KEYS.map((c) => ({ id: this.clinicId(c), name: PARTY_LABELS[c], at: "" }));
    }
    return this.data.clinics;
  }

  /** Whether a clinic ID is in the ledger's clinics tree. */
  async isClinicIdRegistered(idHex: string): Promise<boolean> {
    const ledger = await this.executor.ledger();
    return ledger.clinics.findPathForLeaf(hexToBytes(idHex)) !== undefined;
  }

  /** The administrator registers a clinic by the ID the clinic gave it; the name stays here. */
  async registerClinic(idHex: string, name: string): Promise<StepReport> {
    const id = idHex.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(id)) throw new EntryError("clinicId", "invalid");
    const label = name.trim();
    if (label === "") throw new EntryError("clinicName", "required");
    if (label.length > 60) throw new EntryError("clinicName", "tooLong");
    if (this.registeredClinics.some((c) => c.id === id)) {
      throw new EntryError("clinicId", "duplicate");
    }
    const title = msg("admin.clinic.title");
    try {
      const txId = await this.run("admin", "admin", "registerClinic", hexToBytes(id));
      this.data.clinics = [
        ...this.registeredClinics,
        { id, name: label, at: new Date().toISOString() },
      ];
      this.save();
      return {
        step: "admin-clinic",
        title,
        ok: true,
        actions: [msg("admin.clinic.action", { name: label, id: short(id) })],
        knowledge: [{ party: PARTY.admin, knows: [msg("admin.knows.name")] }],
        public: [msg("admin.public.clinic")],
        txIds: [txId],
      };
    } catch (err) {
      return this.refused("admin-clinic", title, err);
    }
  }

  /** The administrator opens a study with its public rule. */
  async openStudy(name: string, glucoseThreshold: number): Promise<StepReport> {
    const study = studyIdOf(name.trim());
    if (!Number.isInteger(glucoseThreshold) || glucoseThreshold < 1 || glucoseThreshold > 65535) {
      throw new EntryError("glucoseThreshold", "outOfRange");
    }
    const title = msg("admin.study.title");
    try {
      const txId = await this.run(
        "admin",
        "admin",
        "createStudy",
        hexToBytes(study),
        BigInt(glucoseThreshold),
      );
      this.save();
      return {
        step: "admin-study",
        title,
        ok: true,
        actions: [msg("setup.opened", { study: name.trim(), threshold: glucoseThreshold })],
        knowledge: [],
        public: [msg("setup.public.study", { threshold: glucoseThreshold })],
        txIds: [txId],
      };
    } catch (err) {
      return this.refused("admin-study", title, err);
    }
  }

  // ---------- Step 1: the clinic records a visit ----------

  /**
   * Records `visit` as `clinic`, for the patient whose pseudonym is `patientRef`: stores the
   * encrypted record, puts its commitment on-chain, and hands the copy to the patient when the
   * pseudonym belongs to a demo patient.
   */
  private async recordBundle(
    clinic: ClinicKey,
    patientRef: Uint8Array,
    visit: Visit,
  ): Promise<{ entry: VisitEntry; txId: string }> {
    const bundle = newBundle(visit, this.id(clinic, "clinic"), patientRef, randomBytes);
    const id = this.clinicStore(clinic).put(bundle);
    const opening = openingOf(bundle);
    const txId = await this.run(
      "record-visit",
      clinic,
      "recordVisit",
      patientRef,
      opening.record,
      opening.salt,
    );
    const patient = this.patientByRef(hex(patientRef), clinic);
    const entry: VisitEntry = {
      id,
      clinic,
      patient,
      patientRef: hex(patientRef),
      commitment: hex(commitmentOf(bundle)),
      at: new Date().toISOString(),
    };
    this.data.visits.push(entry);
    if (patient) {
      // The clinic hands the patient their copy: the visit and its salt.
      this.patientDevice(patient).put(bundle);
      this.privateStates.set(patient, { ...this.state(patient), visit: opening });
    }
    this.save();
    return { entry, txId };
  }

  private visitReport(
    title: Msg,
    clinic: ClinicKey,
    patient: PatientKey | null,
    summary: Msg,
    entry: VisitEntry,
    txId: string,
  ): StepReport {
    const holder = patient ? PARTY[patient] : msg("party.unknownPatient");
    return {
      step: "record-visit",
      title,
      ok: true,
      actions: [
        summary,
        msg("visit.encrypted", { file: `${entry.id}.bundle` }),
        msg("visit.proved"),
        msg("visit.onChain", { commitment: short(entry.commitment) }),
        msg(patient ? "visit.handed" : "visit.noCopy"),
      ],
      knowledge: [
        {
          party: PARTY[clinic],
          knows: [msg("visit.knows.clinicRecord"), msg("visit.knows.clinicSalt")],
        },
        ...(patient ? [{ party: holder, knows: [msg("visit.knows.patientCopy")] }] : []),
        { party: PARTY.researcher, knows: [msg("visit.knows.nothing")] },
      ],
      public: [msg("visit.public.commitment"), msg("visit.public.when")],
      txIds: [txId],
    };
  }

  /** The guided demo's step 1: the clinic records `patient`'s synthetic visit, once. */
  async recordVisit(patient: PatientKey): Promise<StepReport> {
    const { clinic } = PATIENT_VISITS[patient];
    const title = msg("visit.title", { clinic: REF[clinic], patient: REF[patient] });
    const existing = this.latestVisit(patient);
    if (existing) {
      return {
        step: "record-visit",
        title,
        ok: true,
        actions: [msg("visit.already", { commitment: short(existing.commitment) })],
        knowledge: [],
        public: [],
        txIds: [],
      };
    }
    const visit = this.syntheticVisit(patient);
    // The patient shows the clinic their visit pseudonym for it (for example on a phone).
    const { entry, txId } = await this.recordBundle(clinic, this.ref(patient, clinic), visit);
    const summary = msg("visit.synthetic", {
      glucose: visit.labs.glucose,
      systolic: visit.triage.systolic,
      diastolic: visit.triage.diastolic,
    });
    return this.visitReport(title, clinic, patient, summary, entry, txId);
  }

  /**
   * The clinic's page: records a visit the clinic entered, for the patient whose visit pseudonym
   * is `patientRefHex`. Throws EntryError for a value the clinic must correct.
   */
  async recordEnteredVisit(
    clinic: ClinicKey,
    patientRefHex: string,
    input: VisitInput,
  ): Promise<{ report: StepReport; entry: VisitEntry }> {
    if (!/^[0-9a-fA-F]{64}$/.test(patientRefHex)) throw new EntryError("patientRef", "invalid");
    const visit = visitFromInput(input, PARTY_LABELS[clinic] as Visit["clinic"]);
    const { entry, txId } = await this.recordBundle(clinic, hexToBytes(patientRefHex), visit);
    const patient = entry.patient;
    const title = msg("visit.title", {
      clinic: REF[clinic],
      patient: patient ? REF[patient] : msg("ref.pseudonym", { id: short(entry.patientRef) }),
    });
    const summary = msg("visit.entered", {
      glucose: visit.labs.glucose,
      systolic: visit.triage.systolic,
      diastolic: visit.triage.diastolic,
    });
    return { report: this.visitReport(title, clinic, patient, summary, entry, txId), entry };
  }

  // ---------- Step 2: the patient consents (and step 4: withdraws) ----------

  /** The patient consents to `study` (hex study ID; the guided demo's study by default). */
  async grantConsent(patient: PatientKey, study = this.data.studyId): Promise<StepReport> {
    return this.consent(patient, "grantConsent", study);
  }

  async revokeConsent(patient: PatientKey, study = this.data.studyId): Promise<StepReport> {
    return this.consent(patient, "revokeConsent", study);
  }

  private async consent(
    patient: PatientKey,
    circuit: "grantConsent" | "revokeConsent",
    study: string,
  ): Promise<StepReport> {
    if (!/^[0-9a-f]{64}$/.test(study)) throw new EntryError("study", "invalid");
    const grant = circuit === "grantConsent";
    const step = grant ? "consent-grant" : "consent-revoke";
    const title = grant
      ? msg("consent.grant.title", { patient: REF[patient], study: this.studyMsg(study) })
      : msg("consent.revoke.title", { patient: REF[patient] });
    try {
      const txId = await this.run(step, patient, circuit, hexToBytes(study));
      this.save();
      const pseudonym = short(this.pseudonym(patient, study));
      return {
        step,
        title,
        ok: true,
        actions: [msg(grant ? "consent.grant.action" : "consent.revoke.action", { pseudonym })],
        knowledge: [
          { party: PARTY[patient], knows: [msg("consent.knows.patient")] },
          {
            party: PARTY.researcher,
            knows: [msg(grant ? "consent.knows.grant" : "consent.knows.revoke")],
          },
        ],
        public: [msg(grant ? "consent.public.grant" : "consent.public.revoke")],
        txIds: [txId],
      };
    } catch (err) {
      return this.refused(step, title, err);
    }
  }

  // ---------- Step 3: the researcher asks, the patient answers ----------

  /**
   * The approved researcher creates a request for `study`: a random request secret, kept until the
   * patient answers, whose key it opens on-chain. Returns the request, whose code (requestCodeOf)
   * is handed to the patient.
   */
  async createRequest(study = this.data.studyId): Promise<EligibilityRequest> {
    if (!/^[0-9a-f]{64}$/.test(study)) throw new EntryError("study", "invalid");
    const requestSecret = randomBytes(32);
    await this.run(
      "open-request",
      "researcher",
      "openRequest",
      pureCircuits.requestKey(requestSecret, hexToBytes(study)),
    );
    const request: EligibilityRequest = {
      patient: null,
      study,
      requestSecret: hex(requestSecret),
      requestKey: hex(pureCircuits.requestKey(requestSecret, hexToBytes(study))),
      at: new Date().toISOString(),
      answer: null,
      refusal: null,
    };
    this.data.requests.push(request);
    this.save();
    return request;
  }

  /** The guided demo's step 3: the researcher asks about the demo study, the patient answers. */
  async checkEligibility(patient: PatientKey): Promise<StepReport> {
    return this.answerRequest(patient, requestCodeOf(await this.createRequest()));
  }

  /**
   * The patient answers a request with a proof, using one of their visits (their latest by
   * default). Only the request key, the study, their pseudonym for it and yes or no go on-chain.
   */
  async answerRequest(patient: PatientKey, code: string, visitId?: string): Promise<StepReport> {
    const { study, requestSecret } = parseRequestCode(code);
    const known = this.data.requests.find((r) => r.requestSecret === requestSecret);
    // A code that pairs a request's secret with another study isn't the researcher's code.
    if (known && known.study !== study) throw new EntryError("requestCode", "invalid");
    const request = known ?? this.createRequestRecord(study, requestSecret);
    // A request keeps the first patient who answered it: a second answer is refused by the contract.
    request.patient ??= patient;
    const title = msg("eligibility.title", { researcher: REF.researcher, patient: REF[patient] });
    // The patient's device uses its copy of the chosen visit: by default, the one their earlier
    // answers for the study used, or else their latest.
    const copies = this.patientVisits(patient);
    const chosen = visitId
      ? copies.find((c) => c.entry.id === visitId)
      : ((await this.answeredVisit(patient, study, copies)) ?? copies.at(-1));
    if (visitId && !chosen) throw new EntryError("visitId", "invalid");
    const device = this.patientDevice(patient);
    const copy = chosen
      ? device
          .list()
          .map((id) => device.get(id))
          .find((b) => hex(commitmentOf(b)) === chosen.entry.commitment)
      : undefined;
    this.privateStates.set(patient, {
      ...this.state(patient),
      visit: copy ? openingOf(copy) : null,
    });
    try {
      const txId = await this.run(
        "check-eligibility",
        patient,
        "proveEligibility",
        hexToBytes(requestSecret),
        hexToBytes(study),
      );
      // The researcher reads the answer under the key of their request secret.
      const answer = await this.readAnswer(request);
      if (answer === null || answer === "other study") throw new Error("other study");
      request.answer = answer;
      request.refusal = null;
      this.save();
      return {
        step: "check-eligibility",
        title,
        ok: true,
        actions: [
          msg("eligibility.request", { key: short(request.requestKey) }),
          msg("eligibility.proved"),
          msg("eligibility.read", {
            answer: msg(answer.eligible ? "eligibility.yes" : "eligibility.no"),
          }),
        ],
        knowledge: [
          {
            party: PARTY.researcher,
            knows: [
              msg("eligibility.knows.answer", {
                answer: msg(answer.eligible ? "eligibility.eligible" : "eligibility.notEligible"),
              }),
              msg("eligibility.knows.pseudonym", { pseudonym: short(request.answer.participant) }),
              msg("eligibility.knows.notThe"),
            ],
          },
          { party: PARTY[patient], knows: [msg("eligibility.knows.patient")] },
        ],
        public: [msg("eligibility.public")],
        txIds: [txId],
      };
    } catch (err) {
      const report = this.refused("check-eligibility", title, err);
      if (!request.answer) request.refusal = report.refusal ?? "refused";
      this.save();
      return {
        ...report,
        knowledge: [{ party: PARTY.researcher, knows: [msg("eligibility.knows.refused")] }],
      };
    }
  }

  /** The visit the patient's earlier answers for `study` used, if they answered before. */
  private async answeredVisit<T extends { entry: VisitEntry }>(
    patient: PatientKey,
    study: string,
    copies: T[],
  ): Promise<T | undefined> {
    const sk = this.state(patient).secretKey;
    const participant = pureCircuits.consentTag(sk, hexToBytes(study));
    const ledger = await this.executor.ledger();
    if (!ledger.answerVisits.member(participant)) return undefined;
    const tag = hex(ledger.answerVisits.lookup(participant));
    return copies.find(
      (c) => hex(pureCircuits.visitTag(sk, hexToBytes(c.entry.commitment))) === tag,
    );
  }

  /** A request the session hasn't seen: its code came from another researcher's device. */
  private createRequestRecord(study: string, requestSecret: string): EligibilityRequest {
    const request: EligibilityRequest = {
      patient: null,
      study,
      requestSecret,
      requestKey: hex(pureCircuits.requestKey(hexToBytes(requestSecret), hexToBytes(study))),
      at: new Date().toISOString(),
      answer: null,
      refusal: null,
    };
    this.data.requests.push(request);
    return request;
  }

  private refused(step: string, title: Msg, err: unknown): StepReport {
    const message = err instanceof Error ? err.message : String(err);
    const known = REASONS.find((reason) => message.includes(reason));
    if (!known) throw err;
    return {
      step,
      title,
      ok: false,
      actions: [msg("refused.action", { reason: msg(`reason.${known}`) })],
      knowledge: [],
      public: [msg("refused.public")],
      txIds: [],
      refusal: known,
    };
  }

  /**
   * Every value that must never be public, and values that must be, for the end-to-end privacy
   * check of submitted transactions (src/e2e.ts). DEMO AND TESTS ONLY.
   */
  privacyProbe() {
    const secrets: Record<string, string> = {};
    for (const key of Object.keys(this.data.secrets) as PartyKey[]) {
      secrets[`secret of ${PARTY_LABELS[key]}`] = this.data.secrets[key];
    }
    for (const patient of ["patient1", "patient2"] as const) {
      for (const clinic of CLINIC_KEYS) {
        secrets[`visit pseudonym of ${PARTY_LABELS[patient]} at ${PARTY_LABELS[clinic]}`] = hex(
          this.ref(patient, clinic),
        );
      }
      const bundle = this.clinicBundle(patient);
      if (bundle) {
        secrets[`visit salt of ${PARTY_LABELS[patient]}`] = bundle.salt;
        secrets[`record details of ${PARTY_LABELS[patient]}`] = hex(
          openingOf(bundle).record.details,
        );
      }
    }
    this.data.requests.forEach((r, i) => {
      secrets[`request secret ${i + 1}`] = r.requestSecret;
    });
    // Values that must be public, as a control that the search works: each answered request's
    // key, and the answering patient's pseudonym for that request's own study (not always the
    // demo study: the party pages open others).
    const expected: Record<string, string> = {};
    this.data.requests
      .filter((r) => r.answer)
      .forEach((r, i) => {
        expected[`answered request key ${i + 1}`] = r.requestKey;
        if (r.patient) {
          const study = r.study === this.data.studyId ? "the demo study" : studyNameOf(r.study);
          expected[`pseudonym of ${PARTY_LABELS[r.patient]} for ${study}`] = this.pseudonym(
            r.patient,
            r.study,
          );
        }
      });
    return { secrets, expected };
  }

  // ---------- The attacker's view ----------

  /** Whether `clinic`'s ID is in the ledger's clinics tree. */
  async isClinicRegistered(clinic: ClinicKey): Promise<boolean> {
    const ledger = await this.executor.ledger();
    return ledger.clinics.findPathForLeaf(this.id(clinic, "clinic")) !== undefined;
  }

  /** Whether a recorded visit's commitment is in the ledger's visits tree. */
  async isVisitOnLedger(entry: VisitEntry): Promise<boolean> {
    return (await this.ledgerFindVisit(hexToBytes(entry.commitment))) !== undefined;
  }

  /** The path to `commitment` in the on-chain visits tree, if a clinic recorded it. */
  async ledgerFindVisit(commitment: Uint8Array) {
    return (await this.executor.ledger()).visits.findPathForLeaf(commitment);
  }

  /** Everything anyone reading the public ledger can see, and the size of the raw state. */
  async publicView() {
    const ledger = await this.executor.ledger();
    const bytes = await this.executor.publicStateBytes();
    return {
      network: this.network,
      contractAddress: this.data.contractAddress,
      bytes: bytes.length,
      admin: hex(ledger.admin),
      clinics: { count: Number(ledger.clinics.firstFree()) },
      visits: {
        count: Number(ledger.visits.firstFree()),
        root: String(ledger.visits.root().field),
      },
      studies: [...ledger.studies].map(([id, study]) => ({
        id: hex(id),
        name: new TextDecoder().decode(id).trim(),
        glucoseThreshold: Number(study.glucoseThreshold),
      })),
      consents: [...ledger.consents].map((tag) => hex(tag)),
      answers: [...ledger.answers].map(([key, answer]) => ({
        requestKey: hex(key),
        study: new TextDecoder().decode(answer.study).trim(),
        participant: hex(answer.participant),
        eligible: answer.eligible,
      })),
      rawStateHex: hex(bytes),
    };
  }

  async close() {
    await this.executor.close();
  }
}
