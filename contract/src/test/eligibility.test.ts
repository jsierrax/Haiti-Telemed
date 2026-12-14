import { beforeEach, describe, expect, it } from "vitest";
import { ledger, pureCircuits, type VisitOpening } from "../managed/telesphoros/contract/index.js";
import { by, deploy, ask as open, Party, random, type Sim, visit } from "./parties.js";

describe("eligibility proof with selective disclosure", () => {
  let sim: Sim;
  let admin: Party;
  let clinic: Party;
  let patient: Party;
  let researcher: Party;
  const study = random(32);

  /** An approved researcher opens a request for `s` and hands its secret to the patient. */
  const ask = (s = study) => open(sim, researcher, s);

  /** The clinic records a visit for `p` and hands them their private copy of it. */
  const recordFor = async (p: Party, glucose: bigint): Promise<VisitOpening> => {
    const opening = { clinic: clinic.clinicId, record: visit(glucose), salt: random(32) };
    await by(
      sim,
      clinic,
      "recordVisit",
      p.patientRefAt(clinic.clinicId),
      opening.record,
      opening.salt,
    );
    p.state = { ...p.state, visit: opening };
    return opening;
  };

  /** What the researcher reads for the request whose secret they handed to the patient. */
  const answer = (requestSecret: Uint8Array) =>
    ledger(sim.state).answers.lookup(pureCircuits.requestKey(requestSecret, study));

  beforeEach(async () => {
    admin = new Party("HRDF administrator");
    clinic = new Party("Aquin Community Hospital");
    patient = new Party("Synthetic patient");
    researcher = new Party("Synthetic researcher");
    sim = await deploy(admin);
    await by(sim, admin, "registerClinic", clinic.clinicId);
    await by(sim, admin, "approveResearcher", researcher.researcherId);
    await by(sim, admin, "createStudy", study, 126n);
  });

  it("answers yes for a qualifying record with active consent", async () => {
    await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    const request = await ask();
    await by(sim, patient, "proveEligibility", request, study);
    expect(answer(request).eligible).toBe(true);
    expect(answer(request).study).toEqual(study);
  });

  it("answers no for a record below the threshold", async () => {
    await recordFor(patient, 95n);
    await by(sim, patient, "grantConsent", study);
    const request = await ask();
    await by(sim, patient, "proveEligibility", request, study);
    expect(answer(request).eligible).toBe(false);
  });

  it("counts a value exactly at the threshold as eligible", async () => {
    await recordFor(patient, 126n);
    await by(sim, patient, "grantConsent", study);
    const request = await ask();
    await by(sim, patient, "proveEligibility", request, study);
    expect(answer(request).eligible).toBe(true);
  });

  it("refuses to answer without consent", async () => {
    await recordFor(patient, 140n);
    await expect(by(sim, patient, "proveEligibility", await ask(), study)).rejects.toThrow(
      "no active consent for this study",
    );
  });

  it("refuses to answer after consent is withdrawn", async () => {
    await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    await by(sim, patient, "proveEligibility", await ask(), study);
    await by(sim, patient, "revokeConsent", study);
    await expect(by(sim, patient, "proveEligibility", await ask(), study)).rejects.toThrow(
      "no active consent for this study",
    );
  });

  it("keeps an answer given before consent was withdrawn", async () => {
    await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    const request = await ask();
    await by(sim, patient, "proveEligibility", request, study);
    await by(sim, patient, "revokeConsent", study);
    expect(answer(request).eligible).toBe(true);
  });

  it("refuses a record whose values were changed after the visit", async () => {
    const opening = await recordFor(patient, 95n);
    await by(sim, patient, "grantConsent", study);
    // The patient raises the glucose value on their copy to qualify.
    patient.state = {
      ...patient.state,
      visit: { ...opening, record: { ...opening.record, glucose: 140n } },
    };
    await expect(by(sim, patient, "proveEligibility", await ask(), study)).rejects.toThrow(
      "the record does not match a recorded visit",
    );
  });

  it("refuses another patient's visit", async () => {
    const opening = await recordFor(patient, 140n);
    const other = new Party("Second synthetic patient");
    await by(sim, other, "grantConsent", study);
    other.state = { ...other.state, visit: opening };
    await expect(by(sim, other, "proveEligibility", await ask(), study)).rejects.toThrow(
      "the record does not match a recorded visit",
    );
  });

  it("refuses a visit recorded under the patient's pseudonym for another clinic", async () => {
    const satellite = new Party("Satellite clinic");
    await by(sim, admin, "registerClinic", satellite.clinicId);
    // The satellite clinic records the visit under the pseudonym the patient uses at the hospital.
    const opening = { clinic: satellite.clinicId, record: visit(140n), salt: random(32) };
    await by(
      sim,
      satellite,
      "recordVisit",
      patient.patientRefAt(clinic.clinicId),
      opening.record,
      opening.salt,
    );
    patient.state = { ...patient.state, visit: opening };
    await by(sim, patient, "grantConsent", study);
    await expect(by(sim, patient, "proveEligibility", await ask(), study)).rejects.toThrow(
      "the record does not match a recorded visit",
    );
  });

  it("refuses a visit that no registered clinic recorded", async () => {
    const fake = new Party("Unregistered clinic");
    await by(sim, patient, "grantConsent", study);
    patient.state = {
      ...patient.state,
      visit: { clinic: fake.clinicId, record: visit(140n), salt: random(32) },
    };
    await expect(by(sim, patient, "proveEligibility", await ask(), study)).rejects.toThrow(
      "the record does not match a recorded visit",
    );
  });

  it("answers each request once", async () => {
    await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    const request = await ask();
    await by(sim, patient, "proveEligibility", request, study);
    await expect(by(sim, patient, "proveEligibility", request, study)).rejects.toThrow(
      "request already answered",
    );
  });

  it("refuses a study that does not exist", async () => {
    await recordFor(patient, 140n);
    const missing = random(32);
    await expect(by(sim, patient, "proveEligibility", await ask(missing), missing)).rejects.toThrow(
      "no such study",
    );
  });

  it("doesn't answer a request for one study through another study", async () => {
    const other = random(32);
    await by(sim, admin, "createStudy", other, 100n);
    await recordFor(patient, 110n);
    await by(sim, patient, "grantConsent", other);
    const request = await ask(study);
    await expect(by(sim, patient, "proveEligibility", request, other)).rejects.toThrow(
      "no request from an approved researcher",
    );
    // The researcher asked about `study`: nothing may be stored under that request's key.
    expect(ledger(sim.state).answers.member(pureCircuits.requestKey(request, study))).toBe(false);
  });

  it("accepts more answers for the study from the same visit, with the same result", async () => {
    await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    const first = await ask();
    const second = await ask();
    await by(sim, patient, "proveEligibility", first, study);
    await by(sim, patient, "proveEligibility", second, study);
    expect(answer(second)).toEqual(answer(first));
  });

  it("refuses a second answer for the study from another visit", async () => {
    const low = await recordFor(patient, 95n);
    const high = await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    patient.state = { ...patient.state, visit: low };
    await by(sim, patient, "proveEligibility", await ask(), study);
    patient.state = { ...patient.state, visit: high };
    await expect(by(sim, patient, "proveEligibility", await ask(), study)).rejects.toThrow(
      "answers for this study must use the same visit",
    );
  });

  it("pins a visit per study: another study can use another visit", async () => {
    const other = random(32);
    await by(sim, admin, "createStudy", other, 126n);
    const low = await recordFor(patient, 95n);
    const high = await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    await by(sim, patient, "grantConsent", other);
    patient.state = { ...patient.state, visit: low };
    await by(sim, patient, "proveEligibility", await ask(), study);
    patient.state = { ...patient.state, visit: high };
    const request = await ask(other);
    await by(sim, patient, "proveEligibility", request, other);
    expect(ledger(sim.state).answers.lookup(pureCircuits.requestKey(request, other)).eligible).toBe(
      true,
    );
  });

  it("still works after more visits are recorded", async () => {
    await recordFor(patient, 140n);
    await by(sim, patient, "grantConsent", study);
    const saved = patient.state.visit;
    for (const glucose of [90n, 100n, 110n]) await recordFor(new Party("Other patient"), glucose);
    patient.state = { ...patient.state, visit: saved };
    const request = await ask();
    await by(sim, patient, "proveEligibility", request, study);
    expect(answer(request).eligible).toBe(true);
  });
});
