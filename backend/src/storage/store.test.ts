import { mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "@noble/ciphers/utils.js";
import { Contract, ledger, pureCircuits, Simulator, witnesses } from "@telesphoros/contract";
import { beforeEach, describe, expect, it } from "vitest";
import { generateVisits } from "../data/synthetic.js";
import { commitmentOf, newBundle, openingOf } from "./bundle.js";
import { clinicKey, FolderStore } from "./store.js";

describe("encrypted off-chain storage", () => {
  const [visit] = generateVisits(1);
  if (!visit) throw new Error("no visit");
  const clinicSecret = randomBytes(32);
  const patientSecret = randomBytes(32);
  const clinicId = pureCircuits.clinicId(clinicSecret);
  const patientRef = pureCircuits.patientRef(patientSecret, clinicId);
  let dir: string;
  let store: FolderStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "telesphoros-store-"));
    store = new FolderStore(join(dir, "records"), clinicKey(join(dir, "keys", "clinic.key")));
  });

  it("stores a bundle and reads it back", () => {
    const bundle = newBundle(visit, clinicId, patientRef, randomBytes);
    const id = store.put(bundle);
    expect(store.get(id)).toEqual(bundle);
    expect(store.list()).toEqual([id]);
  });

  it("keeps no readable patient data on disk", () => {
    const id = store.put(newBundle(visit, clinicId, patientRef, randomBytes));
    const onDisk = Buffer.from(store.raw(id)).toString("latin1");
    for (const text of [
      visit.patient.syntheticId,
      visit.clinic,
      "glucose",
      "SYNTHETIC",
      String(visit.labs.glucose),
    ]) {
      expect(onDisk).not.toContain(text);
    }
  });

  it("names files by random IDs that reveal nothing about the patient", () => {
    const id = store.put(newBundle(visit, clinicId, patientRef, randomBytes));
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(id).not.toContain(visit.patient.syntheticId);
  });

  it("refuses a bundle whose bytes were changed", () => {
    const id = store.put(newBundle(visit, clinicId, patientRef, randomBytes));
    const file = join(dir, "records", `${id}.bundle`);
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
    writeFileSync(file, bytes);
    expect(() => store.get(id)).toThrow();
  });

  it("refuses a bundle moved to another ID", () => {
    const a = store.put(newBundle(visit, clinicId, patientRef, randomBytes));
    const b = store.put(newBundle(visit, clinicId, patientRef, randomBytes));
    renameSync(join(dir, "records", `${a}.bundle`), join(dir, "records", `${b}.bundle`));
    expect(() => store.get(b)).toThrow();
  });

  it("can't be read with another key", () => {
    const id = store.put(newBundle(visit, clinicId, patientRef, randomBytes));
    const other = new FolderStore(join(dir, "records"), randomBytes(32));
    expect(() => other.get(id)).toThrow();
  });

  it("uses a fresh salt for every bundle", () => {
    const a = newBundle(visit, clinicId, patientRef, randomBytes);
    const b = newBundle(visit, clinicId, patientRef, randomBytes);
    expect(a.salt).not.toEqual(b.salt);
    expect(commitmentOf(a)).not.toEqual(commitmentOf(b));
  });

  it("matches a decrypted bundle to the commitment the clinic recorded on-chain", async () => {
    const admin = { secretKey: randomBytes(32), visit: null };
    const sim = await Simulator.deploy(
      new Contract(witnesses),
      admin,
      pureCircuits.adminId(admin.secretKey),
    );
    await sim.call("registerClinic", clinicId);
    const bundle = newBundle(visit, clinicId, patientRef, randomBytes);
    const opening = openingOf(bundle);
    sim.as("00".repeat(32), { secretKey: clinicSecret, visit: null });
    await sim.call("recordVisit", patientRef, opening.record, opening.salt);

    const id = store.put(bundle);
    const recomputed = commitmentOf(store.get(id));
    expect(ledger(sim.state).visits.findPathForLeaf(recomputed)).toBeDefined();
  });
});
