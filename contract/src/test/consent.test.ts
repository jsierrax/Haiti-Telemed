import { beforeEach, describe, expect, it } from "vitest";
import { ledger, pureCircuits } from "../managed/telesphoros/contract/index.js";
import { by, deploy, Party, random, type Sim } from "./parties.js";

describe("studies and consent", () => {
  let sim: Sim;
  let admin: Party;
  let patient: Party;
  const study = random(32);
  const otherStudy = random(32);

  const tag = (p: Party, s: Uint8Array) => pureCircuits.consentTag(p.state.secretKey, s);

  beforeEach(async () => {
    admin = new Party("HRDF administrator");
    patient = new Party("Synthetic patient");
    sim = await deploy(admin);
    await by(sim, admin, "createStudy", study, 126n);
    await by(sim, admin, "createStudy", otherStudy, 200n);
  });

  it("lets the administrator create a study with a public threshold", async () => {
    expect(ledger(sim.state).studies.lookup(study).glucoseThreshold).toBe(126n);
  });

  it("refuses a study from anyone but the administrator", async () => {
    await expect(by(sim, patient, "createStudy", random(32), 1n)).rejects.toThrow(
      "not the administrator",
    );
  });

  it("refuses to create the same study twice", async () => {
    await expect(by(sim, admin, "createStudy", study, 1n)).rejects.toThrow("study already exists");
  });

  it("refuses a study with a threshold of 0", async () => {
    await expect(by(sim, admin, "createStudy", random(32), 0n)).rejects.toThrow(
      "the threshold must be above 0",
    );
  });

  it("records consent under the patient's pseudonym for the study", async () => {
    await by(sim, patient, "grantConsent", study);
    expect(ledger(sim.state).consents.member(tag(patient, study))).toBe(true);
    expect(ledger(sim.state).consents.size()).toBe(1n);
  });

  it("refuses consent to a study that does not exist", async () => {
    await expect(by(sim, patient, "grantConsent", random(32))).rejects.toThrow("no such study");
  });

  it("refuses to give the same consent twice", async () => {
    await by(sim, patient, "grantConsent", study);
    await expect(by(sim, patient, "grantConsent", study)).rejects.toThrow("consent already given");
  });

  it("lets the patient withdraw consent", async () => {
    await by(sim, patient, "grantConsent", study);
    await by(sim, patient, "revokeConsent", study);
    expect(ledger(sim.state).consents.member(tag(patient, study))).toBe(false);
  });

  it("lets the patient consent again after withdrawing", async () => {
    await by(sim, patient, "grantConsent", study);
    await by(sim, patient, "revokeConsent", study);
    await by(sim, patient, "grantConsent", study);
    expect(ledger(sim.state).consents.member(tag(patient, study))).toBe(true);
  });

  it("refuses to withdraw consent from a study that does not exist", async () => {
    await expect(by(sim, patient, "revokeConsent", random(32))).rejects.toThrow(
      "no active consent for this study",
    );
  });

  it("does not let anyone else withdraw the patient's consent", async () => {
    await by(sim, patient, "grantConsent", study);
    const mallory = new Party("Mallory");
    await expect(by(sim, mallory, "revokeConsent", study)).rejects.toThrow(
      "no active consent for this study",
    );
    expect(ledger(sim.state).consents.member(tag(patient, study))).toBe(true);
  });

  it("gives the same patient unlinkable pseudonyms in two studies", async () => {
    await by(sim, patient, "grantConsent", study);
    await by(sim, patient, "grantConsent", otherStudy);
    expect(tag(patient, study)).not.toEqual(tag(patient, otherStudy));
    // Neither pseudonym is the patient's visit pseudonym or secret.
    for (const t of [tag(patient, study), tag(patient, otherStudy)]) {
      expect(t).not.toEqual(patient.patientRefAt(new Party("Clinic").clinicId));
      expect(t).not.toEqual(patient.state.secretKey);
    }
  });

  it("gives two patients different pseudonyms in the same study", async () => {
    const other = new Party("Second synthetic patient");
    expect(tag(patient, study)).not.toEqual(tag(other, study));
  });
});
