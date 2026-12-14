import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inputFromVisit } from "../data/entry.js";
import { generateVisits } from "../data/synthetic.js";
import { DemoSession, requestCodeOf } from "../demo/session.js";
import { SimulatorExecutor } from "../demo/simulator-executor.js";
import { type AppState, createApp, newState } from "./app.js";

/** The API around a simulator session, on a random local port. */
async function start(): Promise<{ state: AppState; server: Server; url: string }> {
  const state = newState("simulator");
  state.session = await DemoSession.open(
    new SimulatorExecutor(),
    mkdtempSync(join(tmpdir(), "telesphoros-api-")),
  );
  state.starting = null;
  const server = createServer(createApp(state, join(tmpdir(), "no-such-dist")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { state, server, url: `http://127.0.0.1:${port}` };
}

describe("the clinic's API", () => {
  let api: Awaited<ReturnType<typeof start>>;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${api.url}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const [example] = generateVisits(3, "app-test");
  if (!example) throw new Error("no example");

  beforeEach(async () => {
    api = await start();
  });

  afterEach(async () => {
    await new Promise((resolve) => api.server.close(resolve));
  });

  it("refuses to record a visit before the demo is set up", async () => {
    const r = await call("POST", "/api/clinic/hospital/visits", {
      patientRef: "00".repeat(32),
      visit: {},
    });
    expect(r.status).toBe(409);
  });

  it("gives the clinic's ID and says when it's registered", async () => {
    const before = await call("GET", "/api/clinic/satellite/identity");
    expect(before.json.registered).toBe(false);
    expect(before.json.clinicId).toMatch(/^[0-9a-f]{64}$/);
    await call("POST", "/api/setup");
    const after = await call("GET", "/api/clinic/satellite/identity?lang=fr");
    expect(after.json.registered).toBe(true);
    expect(after.json.label).toBe("Clinique satellite 1");
  });

  it("records a visit typed by the clinic, on the ledger and in the patient's copy", async () => {
    await call("POST", "/api/setup");
    const card = await call("GET", "/api/patient/patient2/card?clinic=satellite");
    const r = await call("POST", "/api/clinic/satellite/visits?lang=fr", {
      patientRef: card.json.patientRef,
      visit: inputFromVisit(example),
    });
    expect(r.status).toBe(200);
    const report = r.json.report as { ok: boolean; title: string };
    expect(report.ok).toBe(true);
    expect(report.title).toBe(
      "1. La clinique satellite 1 enregistre une consultation pour le patient SYN-0002",
    );

    const list = await call("GET", "/api/clinic/satellite/visits");
    const visits = list.json.visits as Record<string, unknown>[];
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({
      onLedger: true,
      glucose: example.labs.glucose,
      systolic: example.triage.systolic,
      localId: example.patient.syntheticId,
      patient: "Patient SYN-0002",
    });
    // The other clinic recorded nothing.
    expect((await call("GET", "/api/clinic/hospital/visits")).json.visits).toEqual([]);
    // The patient got their copy, with exactly the values typed.
    expect(api.state.session?.clinicBundle("patient2")?.visit.labs).toEqual(example.labs);
  });

  it("records a visit for a pseudonym no demo patient has, without a copy", async () => {
    await call("POST", "/api/setup");
    const r = await call("POST", "/api/clinic/hospital/visits", {
      patientRef: "ab".repeat(32),
      visit: inputFromVisit(example),
    });
    const report = r.json.report as { actions: string[] };
    expect(
      report.actions.some((a) => a.startsWith("No patient in the demo has this pseudonym")),
    ).toBe(true);
    const visits = (await call("GET", "/api/clinic/hospital/visits")).json.visits as unknown[];
    expect(visits).toHaveLength(1);
  });

  it("names the field to correct, and records nothing", async () => {
    await call("POST", "/api/setup");
    const card = await call("GET", "/api/patient/patient1/card");
    const visit = inputFromVisit(example);
    visit.values = { ...visit.values, oxygen: "101" };
    const r = await call("POST", "/api/clinic/hospital/visits", {
      patientRef: card.json.patientRef,
      visit,
    });
    expect(r.status).toBe(422);
    expect(r.json).toMatchObject({ field: "oxygen", problem: "outOfRange" });
    const bad = await call("POST", "/api/clinic/hospital/visits", {
      patientRef: "not-hex",
      visit: inputFromVisit(example),
    });
    expect(bad.json).toMatchObject({ field: "patientRef", problem: "invalid" });
    expect((await call("GET", "/api/clinic/hospital/visits")).json.visits).toEqual([]);
  });

  it("refuses an unknown clinic or patient", async () => {
    expect((await call("GET", "/api/clinic/nowhere/identity")).status).toBe(404);
    expect((await call("GET", "/api/patient/patient9/card")).status).toBe(404);
    expect((await call("GET", "/api/nothing")).status).toBe(404);
  });

  it("serves the form's fields and example visits", async () => {
    const fields = await call("GET", "/api/visit-fields");
    expect((fields.json.fields as unknown[]).length).toBe(13);
    const ex = await call("GET", "/api/clinic/example?n=4");
    expect(ex.json).toMatchObject({
      values: expect.objectContaining({ glucose: expect.any(String) }),
    });
  });

  it("keeps the guided demo's steps working", async () => {
    await call("POST", "/api/setup");
    for (const path of ["/api/record-visit", "/api/consent-grant", "/api/check-eligibility"]) {
      const r = await call("POST", path, { patient: "patient1" });
      expect((r.json as { ok: boolean }).ok).toBe(true);
    }
    const status = await call("GET", "/api/status");
    expect((status.json.history as unknown[]).length).toBe(4);
  });
});

describe("the patient's API", () => {
  let api: Awaited<ReturnType<typeof start>>;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${api.url}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const session = () => {
    const s = api.state.session;
    if (!s) throw new Error("no session");
    return s;
  };
  const visits = generateVisits(10, "patient-api");
  /** A visit with the given glucose value, as the clinic would type it. */
  const typed = (glucose: number) => {
    const [first] = visits;
    if (!first) throw new Error("no example visit");
    const v = inputFromVisit(first);
    return { ...v, values: { ...v.values, glucose: String(glucose) } };
  };

  beforeEach(async () => {
    api = await start();
    await call("POST", "/api/setup");
  });

  afterEach(async () => {
    await new Promise((resolve) => api.server.close(resolve));
  });

  it("gives and withdraws consent for a study, and lists it", async () => {
    const study = session().demoStudy;
    const before = await call("GET", "/api/patient/patient1/consents?lang=fr");
    expect(before.json.consents).toEqual([
      expect.objectContaining({
        id: study,
        label: "étude sur le diabète de la FIU",
        active: false,
      }),
    ]);
    const grant = await call("POST", `/api/patient/patient1/consents/${study}`);
    expect((grant.json as { ok: boolean }).ok).toBe(true);
    expect((await call("GET", "/api/patient/patient1/consents")).json.consents).toEqual([
      expect.objectContaining({ active: true, glucoseThreshold: 126 }),
    ]);
    await call("DELETE", `/api/patient/patient1/consents/${study}`);
    expect((await call("GET", "/api/patient/patient1/consents")).json.consents).toEqual([
      expect.objectContaining({ active: false }),
    ]);
  });

  it("answers a request code, once, and only with consent", async () => {
    await call("POST", "/api/record-visit", { patient: "patient1" });
    const study = session().demoStudy;
    const first = requestCodeOf(await session().createRequest(study));

    const noConsent = await call("POST", "/api/patient/patient1/answers", { code: first });
    expect(noConsent.json).toMatchObject({
      ok: false,
      refusal: "no active consent for this study",
    });

    await call("POST", `/api/patient/patient1/consents/${study}`);
    const second = requestCodeOf(await session().createRequest(study));
    const yes = await call("POST", "/api/patient/patient1/answers", { code: second });
    expect(yes.json).toMatchObject({ ok: true });
    const request = session().requests.find((r) => requestCodeOf(r) === second);
    expect(request?.answer?.eligible).toBe(true);
    expect(request?.patient).toBe("patient1");

    const again = await call("POST", "/api/patient/patient2/answers", { code: second });
    expect(again.json).toMatchObject({ ok: false, refusal: "request already answered" });
    // The request keeps the patient who answered it first.
    expect(session().requests.find((r) => requestCodeOf(r) === second)?.patient).toBe("patient1");
  });

  it("answers with the visit the patient chooses", async () => {
    const study = session().demoStudy;
    const at = (clinic: "hospital" | "satellite") => session().patientRef("patient2", clinic);
    await call("POST", "/api/clinic/satellite/visits", {
      patientRef: at("satellite"),
      visit: typed(90),
    });
    await call("POST", "/api/clinic/hospital/visits", {
      patientRef: at("hospital"),
      visit: typed(180),
    });
    await call("POST", `/api/patient/patient2/consents/${study}`);

    const mine = await call("GET", "/api/patient/patient2/visits");
    const list = mine.json.visits as {
      id: string;
      clinic: string;
      visit: { labs: { glucose: number } };
    }[];
    expect(list.map((v) => v.visit.labs.glucose)).toEqual([90, 180]);
    expect(list[0]?.clinic).toBe("Satellite clinic 1");

    const low = requestCodeOf(await session().createRequest(study));
    await call("POST", "/api/patient/patient2/answers", { code: low, visitId: list[0]?.id });
    // The first answer pins its visit for the study: another visit is refused...
    const high = requestCodeOf(await session().createRequest(study));
    const other = await call("POST", "/api/patient/patient2/answers", {
      code: high,
      visitId: list[1]?.id,
    });
    expect(other.json).toMatchObject({
      ok: false,
      refusal: "answers for this study must use the same visit",
    });
    // ...and without a choice, the device uses the pinned visit, not the latest.
    const again = requestCodeOf(await session().createRequest(study));
    expect(
      (await call("POST", "/api/patient/patient2/answers", { code: again })).json,
    ).toMatchObject({ ok: true });
    const answers = session().requests.map((r) => r.answer?.eligible);
    expect(answers).toEqual([false, undefined, false]);
  });

  it("names the field when the request code or the visit is wrong", async () => {
    const bad = await call("POST", "/api/patient/patient1/answers", { code: "not a code" });
    expect(bad.status).toBe(422);
    expect(bad.json).toMatchObject({ field: "requestCode", problem: "invalid" });
    const code = requestCodeOf(await session().createRequest());
    const wrong = await call("POST", "/api/patient/patient1/answers", { code, visitId: "nope" });
    expect(wrong.json).toMatchObject({ field: "visitId", problem: "invalid" });
  });
});

describe("the researcher's API", () => {
  let api: Awaited<ReturnType<typeof start>>;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${api.url}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  type Listed = {
    requestKey: string;
    code: string;
    answer: { eligible: boolean; participant: string } | null;
  };
  const list = async () =>
    (await call("GET", "/api/researcher/requests")).json.requests as Listed[];

  beforeEach(async () => {
    api = await start();
    await call("POST", "/api/setup");
  });

  afterEach(async () => {
    await new Promise((resolve) => api.server.close(resolve));
  });

  it("lists the studies, and only a total of consents: the ledger can't tell studies apart", async () => {
    const r = await call("GET", "/api/researcher/studies?lang=fr");
    expect(r.json.studies).toEqual([
      expect.objectContaining({ glucoseThreshold: 126, label: "étude sur le diabète de la FIU" }),
    ]);
    expect(r.json.activeConsents).toBe(0);
  });

  it("creates a request whose code the patient answers, and reads yes from the ledger", async () => {
    await call("POST", "/api/record-visit", { patient: "patient1" });
    const study = api.state.session?.demoStudy;
    await call("POST", `/api/patient/patient1/consents/${study}`);

    const created = await call("POST", "/api/researcher/requests", { study });
    const code = created.json.code as string;
    expect(code).toMatch(/^tsr1\.[0-9a-f]{64}\.[0-9a-f]{64}$/);
    expect((await list())[0]).toMatchObject({ code, answer: null });

    await call("POST", "/api/patient/patient1/answers", { code });
    const [answered] = await list();
    expect(answered?.answer?.eligible).toBe(true);
    expect(answered?.answer?.participant).toBe(api.state.session?.pseudonym("patient1"));
    expect((await call("GET", "/api/researcher/studies")).json.activeConsents).toBe(1);
  });

  it("can't tell a refused answer from no answer: both are waiting", async () => {
    await call("POST", "/api/record-visit", { patient: "patient2" });
    const created = await call("POST", "/api/researcher/requests", {});
    const code = created.json.code as string;
    const refused = await call("POST", "/api/patient/patient2/answers", { code });
    expect(refused.json).toMatchObject({ ok: false, refusal: "no active consent for this study" });
    const [listed] = await list();
    expect(listed?.answer).toBeNull();
    // Nothing in what the researcher reads names the patient or the reason.
    const text = JSON.stringify(await list());
    expect(text).not.toContain("patient2");
    expect(text).not.toContain("consent");
  });
});

describe("the administrator's API", () => {
  let api: Awaited<ReturnType<typeof start>>;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${api.url}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const THIRD = "3c".repeat(32);
  type Listed = { id: string; name: string; onLedger: boolean };

  beforeEach(async () => {
    api = await start();
  });

  afterEach(async () => {
    await new Promise((resolve) => api.server.close(resolve));
  });

  it("needs the demo set up, then lists the two demo clinics on the ledger", async () => {
    expect((await call("GET", "/api/admin/clinics")).json.clinics).toEqual([]);
    expect((await call("POST", "/api/admin/clinics", { clinicId: THIRD, name: "x" })).status).toBe(
      409,
    );
    await call("POST", "/api/setup");
    const clinics = (await call("GET", "/api/admin/clinics")).json.clinics as Listed[];
    expect(clinics.map((c) => [c.name, c.onLedger])).toEqual([
      ["Aquin Community Hospital", true],
      ["Satellite clinic 1", true],
    ]);
    // The demo clinics' names follow the reader's language.
    const fr = (await call("GET", "/api/admin/clinics?lang=fr")).json.clinics as Listed[];
    expect(fr.map((c) => c.name)).toEqual([
      "Hôpital communautaire d'Aquin",
      "Clinique satellite 1",
    ]);
  });

  it("registers a clinic by its ID, once, and keeps its name off the ledger", async () => {
    await call("POST", "/api/setup");
    const r = await call("POST", "/api/admin/clinics?lang=fr", {
      clinicId: THIRD,
      name: "Clinique de Saint-Louis",
    });
    expect(r.json).toMatchObject({ ok: true, title: "L'administration enregistre une clinique" });
    const clinics = (await call("GET", "/api/admin/clinics")).json.clinics as Listed[];
    expect(clinics.find((c) => c.id === THIRD)?.onLedger).toBe(true);
    const view = await api.state.session?.publicView();
    expect(Buffer.from(view?.rawStateHex ?? "", "hex").toString("latin1")).not.toContain(
      "Saint-Louis",
    );

    const twice = await call("POST", "/api/admin/clinics", { clinicId: THIRD, name: "Again" });
    expect(twice.json).toMatchObject({ field: "clinicId", problem: "duplicate" });
    const bad = await call("POST", "/api/admin/clinics", { clinicId: "xyz", name: "Bad" });
    expect(bad.json).toMatchObject({ field: "clinicId", problem: "invalid" });
  });

  it("opens a study that the researcher and the patient then see", async () => {
    await call("POST", "/api/setup");
    const r = await call("POST", "/api/admin/studies", {
      name: "Hypertension study",
      glucoseThreshold: 140,
    });
    expect(r.json).toMatchObject({ ok: true });
    const studies = (await call("GET", "/api/researcher/studies")).json.studies as {
      name: string;
    }[];
    expect(studies.map((s) => s.name).sort()).toEqual(["FIU diabetes study", "Hypertension study"]);
    const consents = (await call("GET", "/api/patient/patient1/consents")).json.consents as {
      name: string;
      glucoseThreshold: number;
    }[];
    expect(consents.find((c) => c.name === "Hypertension study")?.glucoseThreshold).toBe(140);
  });

  it("explains the contract's refusal of a study that exists, in French", async () => {
    await call("POST", "/api/setup");
    const r = await call("POST", "/api/admin/studies?lang=fr", {
      name: "FIU diabetes study",
      glucoseThreshold: 100,
    });
    expect(r.json).toMatchObject({
      ok: false,
      refusal: "study already exists",
      actions: ["Refusé par le contrat : l'étude existe déjà."],
    });
  });

  it("names the field when a study's name or threshold is wrong", async () => {
    await call("POST", "/api/setup");
    const long = await call("POST", "/api/admin/studies", {
      name: "x".repeat(33),
      glucoseThreshold: 100,
    });
    expect(long.json).toMatchObject({ field: "studyName", problem: "invalid" });
    const zero = await call("POST", "/api/admin/studies", { name: "Zero", glucoseThreshold: 0 });
    expect(zero.json).toMatchObject({ field: "glucoseThreshold", problem: "outOfRange" });
  });
});
