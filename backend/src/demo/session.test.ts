import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { DemoSession, requestCodeOf } from "./session.js";
import { SimulatorExecutor } from "./simulator-executor.js";

describe("the four demo steps on the simulator", () => {
  let session: DemoSession;

  beforeEach(async () => {
    session = await DemoSession.open(
      new SimulatorExecutor(),
      mkdtempSync(join(tmpdir(), "telesphoros-demo-")),
    );
    expect((await session.setup()).ok).toBe(true);
  });

  it("answers yes for the qualifying patient, then refuses after withdrawal", async () => {
    expect((await session.recordVisit("patient1")).ok).toBe(true);
    expect((await session.grantConsent("patient1")).ok).toBe(true);

    const yes = await session.checkEligibility("patient1");
    expect(yes.ok).toBe(true);
    expect(session.requests.at(-1)?.answer?.eligible).toBe(true);

    expect((await session.revokeConsent("patient1")).ok).toBe(true);
    const refused = await session.checkEligibility("patient1");
    expect(refused.ok).toBe(false);
    expect(refused.refusal).toBe("no active consent for this study");
    expect(session.requests.at(-1)?.answer).toBeNull();
  });

  it("answers no for the patient below the threshold", async () => {
    await session.recordVisit("patient2");
    await session.grantConsent("patient2");
    await session.checkEligibility("patient2");
    expect(session.requests.at(-1)?.answer?.eligible).toBe(false);
  });

  it("doesn't let the researcher read an answer proved for another study as theirs", async () => {
    await session.recordVisit("patient1");
    await session.grantConsent("patient1");
    await session.checkEligibility("patient1");
    const request = session.requests.at(-1);
    if (!request) throw new Error("no request");
    expect(await session.readAnswer(request)).toMatchObject({ eligible: true });
    const other = "ab".repeat(32);
    expect(await session.readAnswer({ ...request, study: other })).toBe("other study");
  });

  it("refuses a code that pairs a request's secret with another study", async () => {
    const request = await session.createRequest();
    const forged = requestCodeOf({ ...request, study: "ab".repeat(32) });
    await expect(session.answerRequest("patient1", forged)).rejects.toMatchObject({
      field: "requestCode",
      problem: "invalid",
    });
  });

  it("refuses a request that no approved researcher opened", async () => {
    await session.recordVisit("patient1");
    await session.grantConsent("patient1");
    // A code made up on another device: its key was never opened on-chain.
    const code = requestCodeOf({ study: session.demoStudy, requestSecret: "cd".repeat(32) });
    const report = await session.answerRequest("patient1", code);
    expect(report.ok).toBe(false);
    expect(report.refusal).toBe("no request from an approved researcher");
  });

  it("refuses to answer before consent", async () => {
    await session.recordVisit("patient1");
    const report = await session.checkEligibility("patient1");
    expect(report.refusal).toBe("no active consent for this study");
  });

  it("keeps one visit per patient", async () => {
    await session.recordVisit("patient1");
    const again = await session.recordVisit("patient1");
    expect(again.txIds).toEqual([]);
    expect((await session.publicView()).visits.count).toBe(1);
  });

  it("shows the public view: pseudonyms and yes/no, nothing from the record", async () => {
    await session.recordVisit("patient1");
    await session.grantConsent("patient1");
    await session.checkEligibility("patient1");
    const view = await session.publicView();
    expect(view.clinics.count).toBe(2);
    expect(view.visits.count).toBe(1);
    expect(view.studies).toEqual([
      expect.objectContaining({ name: "FIU diabetes study", glucoseThreshold: 126 }),
    ]);
    expect(view.consents).toEqual([session.pseudonym("patient1")]);
    expect(view.answers).toEqual([
      expect.objectContaining({ participant: session.pseudonym("patient1"), eligible: true }),
    ]);
    const bundle = session.clinicBundle("patient1");
    if (!bundle) throw new Error("no bundle");
    expect(view.rawStateHex).not.toContain(bundle.salt);
    expect(view.rawStateHex).not.toContain(bundle.patientRef);
  });

  it("keeps the clinic's copy encrypted and readable only with its key", async () => {
    await session.recordVisit("patient1");
    const bundle = session.clinicBundle("patient1");
    const raw = Buffer.from(session.clinicCiphertext("patient1") ?? []).toString("latin1");
    expect(bundle?.visit.labs.glucose).toBe(152);
    expect(raw).not.toContain("glucose");
    expect(raw).not.toContain("SYN-0001");
  });
});

describe("sessions saved before visits became a list", () => {
  it("are converted on load, keeping each patient's visit", async () => {
    const { migrate } = await import("./session.js");
    const old = {
      notice: "",
      network: "undeployed",
      contractAddress: "ab",
      studyId: "",
      secrets: {},
      setupDone: true,
      visits: { patient1: { bundleId: "b-1", commitment: "c1", clinic: "hospital" } },
      requests: [],
    };
    const migrated = migrate(old as never);
    expect(migrated.visits).toEqual([
      {
        id: "b-1",
        clinic: "hospital",
        patient: "patient1",
        patientRef: "",
        commitment: "c1",
        at: "",
      },
    ]);
    // A session already in the new shape is left as it is.
    expect(migrate(migrated)).toBe(migrated);
  });
});

describe("the privacy probe's control values", () => {
  it("use each answered request's own study, not only the demo study", async () => {
    const { requestCodeOf } = await import("./session.js");
    const session = await DemoSession.open(
      new SimulatorExecutor(),
      mkdtempSync(join(tmpdir(), "probe-")),
    );
    await session.setup();
    await session.openStudy("Other study", 100);
    const other = (await session.studies()).find((s) => s.name === "Other study")?.id ?? "";
    await session.recordVisit("patient1");
    await session.grantConsent("patient1", other);
    await session.answerRequest("patient1", requestCodeOf(await session.createRequest(other)));

    const { expected } = session.privacyProbe();
    expect(Object.values(expected)).toContain(session.pseudonym("patient1", other));
    expect(Object.values(expected)).not.toContain(session.pseudonym("patient1"));
    // The control values really are on the public ledger.
    const raw = (await session.publicView()).rawStateHex;
    for (const value of Object.values(expected)) expect(raw).toContain(value);
  });
});
