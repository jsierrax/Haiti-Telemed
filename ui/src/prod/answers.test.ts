import { visitFromInput } from "@telesphoros/backend/data/entry";
import { newBundle, openingOf } from "@telesphoros/backend/storage/bundle";
import { ledger, pureCircuits } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { describe, expect, it } from "vitest";
import { ask, by, deploy, Party, random } from "../../../contract/src/test/parties";
import { answeredVisit, answerStatus } from "./answers";
import { fromHex, toHex } from "./vault";

const studyA = "aa".repeat(32);
const studyB = "bb".repeat(32);
const participant = "cc".repeat(32);
const request = { study: studyA, requestSecret: "11".repeat(32) };

const requestKey = toHex(pureCircuits.requestKey(fromHex(request.requestSecret), fromHex(studyA)));
/** `request`, opened on the ledger by an approved researcher. */
const opened = { member: (k: Uint8Array) => toHex(k) === requestKey };

/** A ledger holding one answer, for `study`, under the key of `request`. */
const ledgerWith = (study: string, eligible: boolean) => {
  const key = requestKey;
  const answer = { study: fromHex(study), participant: fromHex(participant), eligible };
  return {
    requests: opened,
    answers: {
      member: (k: Uint8Array) => toHex(k) === key,
      lookup: () => answer,
    },
  } as unknown as Parameters<typeof answerStatus>[0];
};

describe("the researcher reading an answer", () => {
  it("waits while there is no answer", () => {
    expect(answerStatus(null, request)).toEqual({ status: "waiting", participant: null });
  });

  it("says a request no approved researcher opened isn't open: it can't be answered", () => {
    const none = { requests: { member: () => false }, answers: { member: () => false } };
    expect(answerStatus(none as never, request)).toEqual({ status: "unopened", participant: null });
  });

  it("waits for an answer once the request is open", () => {
    const open = { requests: opened, answers: { member: () => false } };
    expect(answerStatus(open as never, request)).toEqual({ status: "waiting", participant: null });
  });

  it("reads yes or no, and who answered, for the study asked about", () => {
    expect(answerStatus(ledgerWith(studyA, true), request)).toEqual({ status: "yes", participant });
    expect(answerStatus(ledgerWith(studyA, false), request).status).toBe("no");
  });

  it("doesn't read an answer proved for another study as yes or no", () => {
    expect(answerStatus(ledgerWith(studyB, true), request)).toEqual({
      status: "other study",
      participant: null,
    });
  });
});

/** A visit with a glucose value of `glucose` mg/dL, as the clinic's form makes it. */
const visitWith = (glucose: number) =>
  visitFromInput(
    {
      patient: { localId: "AQ-0042", age: "51", sex: "F", language: "ht" },
      visitDate: "2026-10-30",
      values: {
        heartRate: "78",
        oxygen: "97",
        respiratoryRate: "16",
        systolic: "128",
        diastolic: "82",
        temperatureC: "36.8",
        bmi: "27.4",
        hematocrit: "39.5",
        glucose: String(glucose),
        hdl: "48",
        ldl: "121",
        hemoglobin: "13.1",
        creatinine: "0.92",
      },
      notes: { ecg: "", otoscope: "" },
    },
    "Aquin Community Hospital",
    new Date("2026-11-01"),
  );

describe("the visit a patient's answers for a study use", () => {
  it("is none before the first answer, then the visit that answer used", async () => {
    const admin = new Party("admin");
    const clinic = new Party("clinic");
    const patient = new Party("patient");
    const sim = await deploy(admin);
    const study = random(32);
    const researcher = new Party("researcher");
    await by(sim, admin, "registerClinic", clinic.clinicId);
    await by(sim, admin, "approveResearcher", researcher.researcherId);
    await by(sim, admin, "createStudy", study, 126n);
    const visits = [95, 140].map((g) =>
      newBundle(visitWith(g), clinic.clinicId, patient.patientRefAt(clinic.clinicId), random),
    );
    for (const v of visits) {
      const o = openingOf(v);
      await by(sim, clinic, "recordVisit", patient.patientRefAt(clinic.clinicId), o.record, o.salt);
    }
    await by(sim, patient, "grantConsent", study);
    const secret = patient.state.secretKey;
    expect(answeredVisit(ledger(sim.state), secret, study, visits)).toBeUndefined();

    patient.state = { ...patient.state, visit: openingOf(visits[0] as (typeof visits)[0]) };
    await by(sim, patient, "proveEligibility", await ask(sim, researcher, study), study);
    expect(answeredVisit(ledger(sim.state), secret, study, visits)).toBe(visits[0]);
    // Another study has no pinned visit yet.
    expect(answeredVisit(ledger(sim.state), secret, random(32), visits)).toBeUndefined();
  });
});
