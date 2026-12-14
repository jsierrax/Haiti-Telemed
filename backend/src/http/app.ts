/**
 * The demo backend's HTTP API, as a request handler that tests can drive without starting the
 * server: the guided demo's steps, each party's endpoints, and the built web page.
 * server.ts creates it and listens; src/http/app.test.ts drives it on the simulator.
 */
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { EntryError, inputFromVisit, type VisitInput } from "../data/entry.js";
import { FIELDS, LIMITS } from "../data/fields.js";
import { generateVisits, SYNTHETIC_NOTICE } from "../data/synthetic.js";
import {
  CLINIC_KEYS,
  type ClinicKey,
  type DemoSession,
  GLUCOSE_THRESHOLD,
  PATIENT_KEYS,
  type PatientKey,
  partyLabel,
  renderReport,
  requestCodeOf,
  STUDY_NAME,
  type StepReport,
} from "../demo/session.js";
import { attackerView } from "../demo/view.js";
import { isLang, type Lang, msg, render } from "../i18n/messages.js";

/** What the API serves: the session once it's open, and what happened so far. */
export type AppState = {
  session: DemoSession | null;
  /** While the session opens (wallet sync), what it's doing; null once ready. */
  starting: string | null;
  /** The step being run, if any: one at a time, since a real proof takes a while. */
  busy: string | null;
  history: StepReport[];
  /** The network the session will run on, shown before it's open. */
  network: string;
};

export function newState(network: string): AppState {
  return { session: null, starting: "Starting…", busy: null, history: [], network };
}

/** A request the API can't serve, with its HTTP status. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of req) text += chunk;
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "the request body is not JSON");
  }
}

const patientOf = (value: unknown): PatientKey => {
  if (!PATIENT_KEYS.includes(value as PatientKey)) throw new HttpError(404, "no such patient");
  return value as PatientKey;
};

const clinicOf = (value: unknown): ClinicKey => {
  if (!CLINIC_KEYS.includes(value as ClinicKey)) throw new HttpError(404, "no such clinic");
  return value as ClinicKey;
};

/** The reader's language, from `?lang=en` or `?lang=fr` on any request; English by default. */
const langOf = (value: unknown): Lang => (isLang(value) ? value : "en");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

/** The API's request handler. `dist` is the built web page's folder. */
export function createApp(state: AppState, dist: string) {
  const ready = (): DemoSession => {
    if (!state.session) throw new HttpError(503, state.starting ?? "not ready");
    return state.session;
  };

  const setUp = (): DemoSession => {
    const session = ready();
    if (!session.isSetUp) throw new HttpError(409, "Set up the demo first.");
    return session;
  };

  /** Runs one step at a time and keeps its report in the history. */
  async function step<T extends { report: StepReport }>(label: string, run: () => Promise<T>) {
    if (state.busy) throw new HttpError(409, `Busy: ${state.busy}`);
    state.busy = label;
    try {
      const result = await run();
      state.history.push(result.report);
      return result;
    } finally {
      state.busy = null;
    }
  }

  const rendered = (report: StepReport, lang: Lang) => ({
    ...renderReport(report, lang),
    seq: state.history.length - 1,
  });

  function status(lang: Lang) {
    const session = state.session;
    return {
      notice: SYNTHETIC_NOTICE,
      starting: state.starting,
      busy: state.busy,
      network: session?.network ?? state.network,
      contractAddress: session?.contractAddress ?? null,
      setUp: session?.isSetUp ?? false,
      lang,
      study: {
        id: STUDY_NAME,
        name: render(msg("study.name"), lang),
        glucoseThreshold: GLUCOSE_THRESHOLD,
      },
      patients: PATIENT_KEYS.map((key) => ({
        key,
        label: partyLabel(key, lang),
        hasVisit: session?.hasVisit(key) ?? false,
        glucose: session?.syntheticVisit(key).labs.glucose ?? null,
      })),
      history: state.history.map((report, seq) => ({ ...renderReport(report, lang), seq })),
    };
  }

  /** The guided demo's steps: POST /api/<step> with { patient }. */
  const DEMO_STEPS: Record<
    string,
    [string, (s: DemoSession, p: PatientKey) => Promise<StepReport>]
  > = {
    "/api/setup": ["Setting up", (s) => s.setup()],
    "/api/record-visit": ["Recording the visit", (s, p) => s.recordVisit(p)],
    "/api/consent-grant": ["Granting consent", (s, p) => s.grantConsent(p)],
    "/api/consent-revoke": ["Withdrawing consent", (s, p) => s.revokeConsent(p)],
    "/api/check-eligibility": ["Proving eligibility", (s, p) => s.checkEligibility(p)],
  };

  async function route(req: IncomingMessage, url: URL, lang: Lang): Promise<[number, unknown]> {
    const path = url.pathname;
    const get = req.method === "GET";
    const post = req.method === "POST";

    if (get && path === "/api/status") return [200, status(lang)];
    if (get && path === "/api/view") {
      const session = setUp();
      return [
        200,
        await attackerView(session, patientOf(url.searchParams.get("patient") ?? "patient1"), lang),
      ];
    }
    if (get && path === "/api/visit-fields") return [200, { fields: FIELDS, limits: LIMITS }];

    const demo = DEMO_STEPS[path];
    if (post && demo) {
      const [label, run] = demo;
      const input = await body(req);
      const session = ready();
      const patient = path === "/api/setup" ? "patient1" : patientOf(input.patient);
      const { report } = await step(label, async () => ({ report: await run(session, patient) }));
      return [200, rendered(report, lang)];
    }

    // ---------- The clinic ----------

    let m = path.match(/^\/api\/clinic\/([^/]+)\/identity$/);
    if (get && m) {
      const clinic = clinicOf(m[1]);
      const session = ready();
      return [
        200,
        {
          clinic,
          label: partyLabel(clinic, lang),
          clinicId: session.clinicId(clinic),
          registered: session.isSetUp ? await session.isClinicRegistered(clinic) : false,
        },
      ];
    }

    m = path.match(/^\/api\/clinic\/([^/]+)\/visits$/);
    if (m) {
      const clinic = clinicOf(m[1]);
      if (get) {
        const session = ready();
        const visits = await Promise.all(
          session.visitsAt(clinic).map(async (entry) => {
            const visit = session.bundleOf(entry).visit;
            return {
              id: entry.id,
              at: entry.at,
              visitDate: visit.visitDate,
              localId: visit.patient.syntheticId,
              patient: entry.patient ? partyLabel(entry.patient, lang) : null,
              patientRef: entry.patientRef,
              commitment: entry.commitment,
              onLedger: await session.isVisitOnLedger(entry),
              glucose: visit.labs.glucose,
              systolic: visit.triage.systolic,
              diastolic: visit.triage.diastolic,
            };
          }),
        );
        return [200, { visits }];
      }
      if (post) {
        const input = await body(req);
        const session = setUp();
        const { report, entry } = await step("Recording the visit", () =>
          session.recordEnteredVisit(
            clinic,
            typeof input.patientRef === "string" ? input.patientRef : "",
            (input.visit ?? {}) as VisitInput,
          ),
        );
        return [
          200,
          { report: rendered(report, lang), visit: { id: entry.id, commitment: entry.commitment } },
        ];
      }
    }

    // An example visit to fill the form with: synthetic, generated from the mind-map fields.
    if (get && path === "/api/clinic/example") {
      const index = Number(url.searchParams.get("n") ?? 0);
      const visits = generateVisits(50, "telesphoros-form-examples");
      const visit = visits[Math.abs(Math.trunc(index)) % visits.length];
      if (!visit) throw new HttpError(500, "no example visit");
      return [200, inputFromVisit(visit)];
    }

    // ---------- The administrator ----------

    if (path === "/api/admin/clinics") {
      const session = ready();
      if (get) {
        // The two demo clinics have translated names; names the administrator typed stay as typed.
        const demo = new Map(CLINIC_KEYS.map((k) => [session.clinicId(k), k] as const));
        const clinics = await Promise.all(
          session.registeredClinics.map(async (c) => {
            const key = demo.get(c.id);
            return {
              ...c,
              name: key ? partyLabel(key, lang) : c.name,
              onLedger: session.isSetUp ? await session.isClinicIdRegistered(c.id) : false,
            };
          }),
        );
        return [200, { clinics }];
      }
      if (post) {
        const input = await body(req);
        setUp();
        const { report } = await step("Registering a clinic", async () => ({
          report: await session.registerClinic(
            typeof input.clinicId === "string" ? input.clinicId : "",
            typeof input.name === "string" ? input.name : "",
          ),
        }));
        return [200, rendered(report, lang)];
      }
    }

    if (post && path === "/api/admin/studies") {
      const input = await body(req);
      const session = setUp();
      const threshold = Number(input.glucoseThreshold);
      const { report } = await step("Opening a study", async () => ({
        report: await session.openStudy(
          typeof input.name === "string" ? input.name : "",
          threshold,
        ),
      }));
      return [200, rendered(report, lang)];
    }

    // ---------- The researcher ----------

    if (get && path === "/api/researcher/studies") {
      const session = setUp();
      const studies = await session.studies();
      return [
        200,
        {
          studies: studies.map((study) => ({
            ...study,
            label: study.id === session.demoStudy ? render(msg("study.name"), lang) : study.name,
          })),
          activeConsents: await session.activeConsents(),
        },
      ];
    }

    if (path === "/api/researcher/requests") {
      const session = setUp();
      if (post) {
        const input = await body(req);
        const study = typeof input.study === "string" ? input.study : session.demoStudy;
        const request = await session.createRequest(study);
        return [
          200,
          { code: requestCodeOf(request), requestKey: request.requestKey, at: request.at },
        ];
      }
      if (get) {
        // Read from the ledger, as the researcher would: only answers that reached it.
        const requests = await Promise.all(
          session.requests.map(async (r) => ({
            requestKey: r.requestKey,
            code: requestCodeOf(r),
            study: r.study,
            at: r.at,
            answer: await session.readAnswer(r),
          })),
        );
        return [200, { requests: requests.reverse() }];
      }
    }

    // ---------- The patient ----------

    m = path.match(/^\/api\/patient\/([^/]+)\/visits$/);
    if (get && m) {
      const patient = patientOf(m[1]);
      const session = ready();
      return [
        200,
        {
          visits: session.patientVisits(patient).map(({ entry, visit }) => ({
            id: entry.id,
            at: entry.at,
            clinic: partyLabel(entry.clinic, lang),
            visit,
          })),
        },
      ];
    }

    m = path.match(/^\/api\/patient\/([^/]+)\/consents$/);
    if (get && m) {
      const patient = patientOf(m[1]);
      const session = setUp();
      const consents = await session.consentsOf(patient);
      return [
        200,
        {
          consents: consents.map((c) => ({
            ...c,
            label: c.id === session.demoStudy ? render(msg("study.name"), lang) : c.name,
          })),
        },
      ];
    }

    m = path.match(/^\/api\/patient\/([^/]+)\/consents\/([0-9a-f]{64})$/);
    if (m && (post || req.method === "DELETE")) {
      const patient = patientOf(m[1]);
      const study = m[2] ?? "";
      const session = setUp();
      const { report } = await step(
        post ? "Granting consent" : "Withdrawing consent",
        async () => ({
          report: post
            ? await session.grantConsent(patient, study)
            : await session.revokeConsent(patient, study),
        }),
      );
      return [200, rendered(report, lang)];
    }

    m = path.match(/^\/api\/patient\/([^/]+)\/answers$/);
    if (post && m) {
      const patient = patientOf(m[1]);
      const input = await body(req);
      const session = setUp();
      const { report } = await step("Proving eligibility", async () => ({
        report: await session.answerRequest(
          patient,
          typeof input.code === "string" ? input.code : "",
          typeof input.visitId === "string" && input.visitId ? input.visitId : undefined,
        ),
      }));
      return [200, rendered(report, lang)];
    }

    // The patient's card for one clinic: each clinic sees a different visit pseudonym.
    m = path.match(/^\/api\/patient\/([^/]+)\/card$/);
    if (get && m) {
      const patient = patientOf(m[1]);
      const clinic = clinicOf(url.searchParams.get("clinic") ?? "hospital");
      const session = ready();
      return [
        200,
        {
          patient,
          clinic,
          label: partyLabel(patient, lang),
          patientRef: session.patientRef(patient, clinic),
        },
      ];
    }

    throw new HttpError(404, "no such endpoint");
  }

  function serveStatic(res: ServerResponse, path: string) {
    if (!existsSync(dist)) {
      return send(res, 404, { error: "Build the page first: npm run build --workspace ui" });
    }
    const safe = normalize(path).replace(/^(\.\.[/\\])+/, "");
    let file = join(dist, safe);
    if (!file.startsWith(dist) || !existsSync(file) || safe === "/")
      file = join(dist, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/")) {
      if (req.method === "GET") return serveStatic(res, url.pathname);
      return send(res, 405, { error: "method not allowed" });
    }
    try {
      const [status, payload] = await route(req, url, langOf(url.searchParams.get("lang")));
      send(res, status, payload);
    } catch (err) {
      if (err instanceof EntryError) {
        return send(res, 422, { error: err.message, field: err.field, problem: err.problem });
      }
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      send(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
}
