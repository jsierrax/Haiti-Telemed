/**
 * The demo backend's API (backend/src/server.ts). Types mirror backend/src/demo/session.ts. Every
 * request carries the page's language, and the backend answers in it.
 */
import type { Lang } from "./i18n";

export type PatientKey = "patient1" | "patient2";

export type StepReport = {
  /** Position in the session's history, a stable key for the list. */
  seq?: number;
  step: string;
  title: string;
  ok: boolean;
  actions: string[];
  knowledge: { party: string; knows: string[] }[];
  public: string[];
  txIds: string[];
  refusal?: string;
};

export type Status = {
  notice: string;
  starting: string | null;
  busy: string | null;
  network: string;
  contractAddress: string | null;
  setUp: boolean;
  lang: Lang;
  /** `id` is the study's name as stored on-chain; `name` is translated. */
  study: { id: string; name: string; glucoseThreshold: number };
  patients: { key: PatientKey; label: string; hasVisit: boolean; glucose: number | null }[];
  history: StepReport[];
};

export type View = {
  lang: Lang;
  /** The patient's name on its own, and as named inside a sentence ("le patient SYN-0001"). */
  patient: string;
  patientRef: string;
  public: {
    network: string;
    contractAddress: string | null;
    bytes: number;
    admin: string;
    clinics: { count: number };
    visits: { count: number; root: string };
    studies: { id: string; name: string; glucoseThreshold: number }[];
    consents: string[];
    answers: { requestKey: string; study: string; participant: string; eligible: boolean }[];
    rawStateHex: string;
  };
  researcher: {
    requestKey: string;
    at: string;
    answer: string | null;
    participant: string | null;
    refusal: string | null;
  }[];
  clinic: {
    name: string;
    record: {
      patient: { syntheticId: string; age: number; sex: string; language: string };
      visitDate: string;
      triage: Record<string, number>;
      labs: Record<string, number>;
      attachments: { ecg: string; otoscope: string };
    };
    salt: string;
    commitment: string;
    encryptedBytes: number;
    encryptedPreview: string;
    pseudonymInStudy: string;
    visitPseudonym: string;
  } | null;
  tamper: {
    original: number;
    changed: number;
    matchesLedger: boolean;
    originalMatches: boolean;
  } | null;
};

/** One measured field of the visit form, as the backend defines it (backend/src/data/fields.ts). */
export type FieldSpec = {
  key: string;
  group: "triage" | "labs";
  unit: string;
  decimals: number;
  min: number;
  max: number;
  warnMin: number;
  warnMax: number;
};

export type VisitFields = {
  fields: FieldSpec[];
  limits: {
    localIdMax: number;
    ageMax: number;
    notesMax: number;
    sexes: string[];
    languages: string[];
  };
};

/** A visit as the clinic's form holds it: every value as typed. */
export type VisitInput = {
  patient: { localId: string; age: string; sex: string; language: string };
  visitDate: string;
  values: Record<string, string>;
  notes: { ecg: string; otoscope: string };
};

export type ClinicKey = "hospital" | "satellite";

export type ClinicIdentity = {
  clinic: ClinicKey;
  label: string;
  clinicId: string;
  registered: boolean;
};

export type ClinicVisit = {
  id: string;
  at: string;
  visitDate: string;
  localId: string;
  patient: string | null;
  patientRef: string;
  commitment: string;
  onLedger: boolean;
  glucose: number;
  systolic: number;
  diastolic: number;
};

/** A full visit, as the patient's copy holds it. */
export type Visit = {
  patient: { syntheticId: string; age: number; sex: string; language: string };
  clinic: string;
  visitDate: string;
  triage: Record<string, number>;
  labs: Record<string, number>;
  attachments: { ecg: string; otoscope: string };
};

export type PatientVisit = { id: string; at: string; clinic: string; visit: Visit };

export type Consent = {
  id: string;
  name: string;
  label: string;
  glucoseThreshold: number;
  active: boolean;
};

export type Study = { id: string; name: string; label: string; glucoseThreshold: number };

/**
 * A request as the researcher reads it: its answer is null until one reaches the ledger, and
 * "other study" when the answer was proved for another study than the one asked about.
 */
export type ResearchRequest = {
  requestKey: string;
  code: string;
  study: string;
  at: string;
  answer: { eligible: boolean; participant: string } | "other study" | null;
};

/** The backend refused a value: which field, and why. */
export class FieldError extends Error {
  constructor(
    readonly field: string,
    readonly problem: string,
  ) {
    super(`${field}: ${problem}`);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const data = (await res.json()) as T & { error?: string; field?: string; problem?: string };
  if (res.status === 422 && data.field && data.problem)
    throw new FieldError(data.field, data.problem);
  if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  return data;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  status: (lang: Lang) => request<Status>(`/api/status?lang=${lang}`),
  view: (patient: PatientKey, lang: Lang) =>
    request<View>(`/api/view?patient=${patient}&lang=${lang}`),
  step: (path: string, patient: PatientKey, lang: Lang) =>
    request<StepReport>(`/api/${path}?lang=${lang}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ patient }),
    }),
  visitFields: () => request<VisitFields>("/api/visit-fields"),
  exampleVisit: (n: number) => request<VisitInput>(`/api/clinic/example?n=${n}`),
  clinicIdentity: (clinic: ClinicKey, lang: Lang) =>
    request<ClinicIdentity>(`/api/clinic/${clinic}/identity?lang=${lang}`),
  clinicVisits: (clinic: ClinicKey, lang: Lang) =>
    request<{ visits: ClinicVisit[] }>(`/api/clinic/${clinic}/visits?lang=${lang}`),
  recordVisit: (clinic: ClinicKey, patientRef: string, visit: VisitInput, lang: Lang) =>
    request<{ report: StepReport; visit: { id: string; commitment: string } }>(
      `/api/clinic/${clinic}/visits?lang=${lang}`,
      json("POST", { patientRef, visit }),
    ),
  patientCard: (patient: PatientKey, clinic: ClinicKey, lang: Lang) =>
    request<{ patient: PatientKey; clinic: ClinicKey; label: string; patientRef: string }>(
      `/api/patient/${patient}/card?clinic=${clinic}&lang=${lang}`,
    ),
  patientVisits: (patient: PatientKey, lang: Lang) =>
    request<{ visits: PatientVisit[] }>(`/api/patient/${patient}/visits?lang=${lang}`),
  patientConsents: (patient: PatientKey, lang: Lang) =>
    request<{ consents: Consent[] }>(`/api/patient/${patient}/consents?lang=${lang}`),
  setConsent: (patient: PatientKey, study: string, give: boolean, lang: Lang) =>
    request<StepReport>(`/api/patient/${patient}/consents/${study}?lang=${lang}`, {
      method: give ? "POST" : "DELETE",
    }),
  answerRequest: (patient: PatientKey, code: string, visitId: string | null, lang: Lang) =>
    request<StepReport>(
      `/api/patient/${patient}/answers?lang=${lang}`,
      json("POST", { code, visitId }),
    ),
  researcherStudies: (lang: Lang) =>
    request<{ studies: Study[]; activeConsents: number }>(`/api/researcher/studies?lang=${lang}`),
  researcherRequests: () => request<{ requests: ResearchRequest[] }>("/api/researcher/requests"),
  createRequest: (study: string) =>
    request<{ code: string; requestKey: string; at: string }>(
      "/api/researcher/requests",
      json("POST", { study }),
    ),
  adminClinics: (lang: Lang) =>
    request<{ clinics: { id: string; name: string; at: string; onLedger: boolean }[] }>(
      `/api/admin/clinics?lang=${lang}`,
    ),
  registerClinic: (clinicId: string, name: string, lang: Lang) =>
    request<StepReport>(`/api/admin/clinics?lang=${lang}`, json("POST", { clinicId, name })),
  openStudy: (name: string, glucoseThreshold: number, lang: Lang) =>
    request<StepReport>(
      `/api/admin/studies?lang=${lang}`,
      json("POST", { name, glucoseThreshold }),
    ),
  setup: (lang: Lang) => request<StepReport>(`/api/setup?lang=${lang}`, json("POST", {})),
};
