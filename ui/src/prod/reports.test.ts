// @vitest-environment node
// The contract runs in the simulator here, for a real ledger to check the reports against.
import "fake-indexeddb/auto";
import { ledger, pureCircuits } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { beforeEach, describe, expect, it } from "vitest";
import { ask, by, deploy, Party, random, visit } from "../../../contract/src/test/parties";
import { failureOf, PaymentFailed, storedFailure } from "./action";
import { ServiceError } from "./chain/hrdf";
import { disclosureOf } from "./disclosure";
import {
  addHistory,
  forgetHistory,
  HISTORY_SIZE,
  type HistoryEntry,
  updateHistory,
} from "./history";
import { hasLanded } from "./landing";
import { vault } from "./store";
import { freshVaults } from "./testVaults";
import { toHex } from "./vault";

const study = new Uint8Array(32).fill(0x20);
study.set(new TextEncoder().encode("FIU diabetes 2026"));

/** A contract with a clinic, a study, a recorded visit, a consent and an answer. */
async function world() {
  const admin = new Party("admin");
  const clinic = new Party("clinic");
  const patient = new Party("patient");
  const researcher = new Party("researcher");
  const sim = await deploy(admin);
  await by(sim, admin, "registerClinic", clinic.clinicId);
  await by(sim, admin, "approveResearcher", researcher.researcherId);
  await by(sim, admin, "createStudy", study, 150n);
  const opening = { clinic: clinic.clinicId, record: visit(163n), salt: random(32) };
  await by(
    sim,
    clinic,
    "recordVisit",
    patient.patientRefAt(clinic.clinicId),
    opening.record,
    opening.salt,
  );
  patient.state = { ...patient.state, visit: opening };
  await by(sim, patient, "grantConsent", study);
  const requestSecret = await ask(sim, researcher, study);
  await by(sim, patient, "proveEligibility", requestSecret, study);
  return { admin, clinic, patient, researcher, opening, requestSecret, l: ledger(sim.state) };
}

describe("when an action has landed", () => {
  it("tells, for each kind of action, from the ledger", async () => {
    const w = await world();
    const leaf = pureCircuits.visitLeaf(
      w.clinic.clinicId,
      w.patient.patientRefAt(w.clinic.clinicId),
      w.opening.record,
      w.opening.salt,
    );
    const tag = pureCircuits.consentTag(w.patient.state.secretKey, study);
    expect(hasLanded({ kind: "clinic", id: toHex(w.clinic.clinicId) }, w.l)).toBe(true);
    expect(hasLanded({ kind: "clinic", id: "11".repeat(32) }, w.l)).toBe(false);
    expect(hasLanded({ kind: "researcher", id: toHex(w.researcher.researcherId) }, w.l)).toBe(true);
    expect(hasLanded({ kind: "researcher", id: toHex(w.clinic.researcherId) }, w.l)).toBe(false);
    const key = toHex(pureCircuits.requestKey(w.requestSecret, study));
    expect(hasLanded({ kind: "request", key }, w.l)).toBe(true);
    expect(hasLanded({ kind: "request", key: "22".repeat(32) }, w.l)).toBe(false);
    expect(hasLanded({ kind: "study", id: toHex(study) }, w.l)).toBe(true);
    expect(hasLanded({ kind: "visit", leaf: toHex(leaf) }, w.l)).toBe(true);
    expect(hasLanded({ kind: "consent", tag: toHex(tag), present: true }, w.l)).toBe(true);
    expect(hasLanded({ kind: "consent", tag: toHex(tag), present: false }, w.l)).toBe(false);
    expect(
      hasLanded(
        { kind: "answer", key: toHex(pureCircuits.requestKey(w.requestSecret, study)) },
        w.l,
      ),
    ).toBe(true);
  });
});

describe("what an action made public, and what stayed private", () => {
  it("a visit: only its commitment, which the ledger holds; the record and the pseudonym stay", async () => {
    const w = await world();
    const d = disclosureOf(
      "recordVisit",
      [w.patient.patientRefAt(w.clinic.clinicId), w.opening.record, w.opening.salt],
      w.clinic.state,
      w.l,
    );
    const commitment = d.public.find((i) => i.label === "disclosure.commitment")?.value ?? "";
    expect(w.l.visits.findPathForLeaf(Buffer.from(commitment, "hex"))).toBeDefined();
    expect(d.public.map((i) => i.value)).not.toContain(
      toHex(w.patient.patientRefAt(w.clinic.clinicId)),
    );
    expect(d.private.map((i) => i.label)).toEqual([
      "disclosure.patientPseudonym",
      "disclosure.glucose",
      "disclosure.record",
      "disclosure.salt",
      "disclosure.clinicSecret",
    ]);
    expect(d.private.find((i) => i.label === "disclosure.glucose")?.value).toBe("163 mg/dL");
  });

  it("an answer: the request's key, the pseudonym for the study and yes or no, as on the ledger", async () => {
    const w = await world();
    const d = disclosureOf("proveEligibility", [w.requestSecret, study], w.patient.state, w.l);
    const value = (label: string) => d.public.find((i) => i.label === label)?.value;
    expect(value("disclosure.requestKey")).toBe(
      toHex(pureCircuits.requestKey(w.requestSecret, study)),
    );
    expect(value("disclosure.study")).toBe("FIU diabetes 2026");
    const tag = value("disclosure.pseudonym") ?? "";
    expect(w.l.consents.member(Buffer.from(tag, "hex"))).toBe(true);
    expect(value("disclosure.answer")).toBe("disclosure.yes");
    // The glucose, the clinic and the request's secret stay on the device.
    const kept = d.private.map((i) => i.value);
    expect(kept).toContain("163 mg/dL");
    expect(kept).toContain(toHex(w.clinic.clinicId));
    expect(d.public.map((i) => i.value)).not.toContain(toHex(w.requestSecret));
  });

  it("an answer still to be paid by the researcher says so", async () => {
    const w = await world();
    const d = disclosureOf("proveEligibility", [random(32), study], w.patient.state, null);
    expect(d.public.find((i) => i.label === "disclosure.answer")?.value).toBe(
      "disclosure.onceOnLedger",
    );
  });

  it("a consent, a study and a clinic", async () => {
    const w = await world();
    const consent = disclosureOf("grantConsent", [study], w.patient.state, w.l);
    expect(consent.public[1]?.value).toBe(
      toHex(pureCircuits.consentTag(w.patient.state.secretKey, study)),
    );
    expect(consent.private).toEqual([
      { label: "disclosure.patientSecret", value: "disclosure.neverSent", words: true },
    ]);
    const created = disclosureOf("createStudy", [study, 150n], w.admin.state, w.l);
    expect(created.public.map((i) => i.value)).toEqual(["FIU diabetes 2026", "≥ 150 mg/dL"]);
    const registered = disclosureOf("registerClinic", [w.clinic.clinicId], w.admin.state, w.l);
    expect(registered.public[0]?.label).toBe("disclosure.clinicHash");
  });

  it("a researcher's approval and a request: only the ID's hash and the request's key", async () => {
    const w = await world();
    const approval = disclosureOf(
      "approveResearcher",
      [w.researcher.researcherId],
      w.admin.state,
      w.l,
    );
    expect(approval.public).toEqual([
      { label: "disclosure.researcherHash", value: toHex(w.researcher.researcherId) },
    ]);
    const key = pureCircuits.requestKey(w.requestSecret, study);
    const opened = disclosureOf("openRequest", [key], w.researcher.state, w.l, w.requestSecret);
    expect(opened.public[0]).toEqual({ label: "disclosure.requestKey", value: toHex(key) });
    expect(w.l.requests.member(key)).toBe(true);
    // The researcher isn't named; the request's secret and the researcher's secret stay here.
    expect(opened.public.map((i) => i.value)).not.toContain(toHex(w.researcher.researcherId));
    expect(opened.private.map((i) => i.label)).toEqual([
      "disclosure.requestSecret",
      "disclosure.researcherSecret",
    ]);
    expect(opened.private[0]?.value).toBe(toHex(w.requestSecret));
  });
});

describe("the history", () => {
  const entry = (id: string): HistoryEntry => ({
    id,
    circuit: "grantConsent",
    subject: "FIU diabetes 2026",
    at: "2026-11-02T10:00:00.000Z",
    status: "failed",
    txId: null,
    prover: "service",
    payer: "hrdf",
    ms: {},
    bytes: 9150,
    failure: { kind: "service", detail: "node unreachable" },
    retry: { provenHex: "00ff", landing: { kind: "consent", tag: "ab".repeat(32), present: true } },
  });

  beforeEach(async () => {
    await freshVaults();
  });

  it("keeps entries newest first, across a reload, and updates one in place", async () => {
    await addHistory("patient", entry("a"));
    await addHistory("patient", { ...entry("b"), status: "landed", txId: "00b1" });
    forgetHistory();
    await updateHistory("patient", "a", ({ retry: _r, failure: _f, ...rest }) => ({
      ...rest,
      status: "landed",
      txId: "00a1",
    }));
    const kept = await (await vault("patient")).get<HistoryEntry[]>("patient/history");
    expect(kept?.map((e) => `${e.id}:${e.status}`)).toEqual(["b:landed", "a:landed"]);
    expect(kept?.[1]?.retry).toBeUndefined();
    expect(kept?.[1]?.txId).toBe("00a1");
  });

  it("keeps at most the last entries", async () => {
    for (let i = 0; i < HISTORY_SIZE + 5; i++) await addHistory("clinic", entry(`e${i}`));
    const kept = await (await vault("clinic")).get<HistoryEntry[]>("clinic/history");
    expect(kept).toHaveLength(HISTORY_SIZE);
    expect(kept?.[0]?.id).toBe(`e${HISTORY_SIZE + 4}`);
  });
});

describe("a failed payment", () => {
  it("keeps its proof, and reads as the payment's own failure", () => {
    const failed = new PaymentFailed("00ff", new ServiceError(429, "limit"));
    expect(failed.provenHex).toBe("00ff");
    expect(failureOf(failed)).toEqual({ kind: "limit" });
    expect(
      storedFailure(failureOf(new PaymentFailed("00", new Error("node unreachable")))),
    ).toEqual({
      kind: "failed",
      detail: "node unreachable",
    });
  });
});
