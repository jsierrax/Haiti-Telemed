import { visitFromInput } from "@telesphoros/backend/data/entry";
import { newBundle } from "@telesphoros/backend/storage/bundle";
import qrcode from "qrcode-generator";
import { describe, expect, it } from "vitest";
import { toHex } from "./vault";
import {
  commitmentHex,
  decodeCopy,
  decryptCopyWithPassphrase,
  encodeCopy,
  encryptCopyWithPassphrase,
  generatePassphrase,
  inspectCopy,
  makePatientCard,
  openSealedCopy,
  parsePatientCard,
  patientEncPublic,
  sealCopy,
} from "./visitCopy";

const visit = visitFromInput(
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
      glucose: "142",
      hdl: "48",
      ldl: "121",
      hemoglobin: "13.1",
      creatinine: "0.92",
    },
    notes: { ecg: "x".repeat(500), otoscope: "y".repeat(500) },
  },
  "Aquin Community Hospital",
  new Date("2026-11-01"),
);
const clinicId = new Uint8Array(32).fill(1);
const patientSecret = new Uint8Array(32).fill(7);
const otherSecret = new Uint8Array(32).fill(8);
const bundle = newBundle(visit, clinicId, new Uint8Array(32).fill(2), (n) =>
  new Uint8Array(n).fill(3),
);

describe("the patient's card", () => {
  it("encodes and parses a card, and derives unlinkable encryption keys per clinic", () => {
    const pubA = patientEncPublic(patientSecret, clinicId);
    const pubB = patientEncPublic(patientSecret, new Uint8Array(32).fill(9));
    expect(toHex(pubA)).not.toBe(toHex(pubB));

    const ref = "aa".repeat(32);
    const card = makePatientCard(ref, pubA);
    expect(card).toMatch(/^tpc1\.[0-9a-f]{64}\.[0-9a-f]{64}$/);
    expect(parsePatientCard(card)).toEqual({ patientRef: ref, encPub: toHex(pubA) });
    expect(parsePatientCard(ref)).toEqual({ patientRef: ref, encPub: null });
    expect(parsePatientCard("HoodNawi00000")).toBeNull();
  });
});

describe("the patient's copy of a visit", () => {
  it("decodes legacy plaintext copies with the same commitment", () => {
    const back = decodeCopy(encodeCopy(bundle));
    expect(back).toEqual(bundle);
    expect(commitmentHex(back as typeof bundle)).toBe(commitmentHex(bundle));
  });

  it("refuses anything that isn't a copy", () => {
    expect(decodeCopy("tsr1.abc")).toBeNull();
    expect(decodeCopy(JSON.stringify({ type: "telesphoros-visit", format: 2 }))).toBeNull();
    const broken = JSON.parse(encodeCopy(bundle));
    broken.salt = "zz";
    expect(decodeCopy(JSON.stringify(broken))).toBeNull();
    expect(inspectCopy("tsr1.abc")).toBeNull();
  });

  it("seals a visit for one patient's card key so nobody else can read it", () => {
    const pub = toHex(patientEncPublic(patientSecret, clinicId));
    const sealed = sealCopy(bundle, pub);
    // No medical data or patient local ID appears in plaintext.
    expect(sealed).not.toContain("AQ-0042");
    expect(sealed).not.toContain("Aquin");
    expect(sealed).not.toContain("142");

    const inspected = inspectCopy(sealed);
    expect(inspected?.kind).toBe("sealed");
    if (inspected?.kind !== "sealed") throw new Error("expected sealed copy");

    const opened = openSealedCopy(inspected.envelope, patientSecret);
    expect(opened).toEqual(bundle);
    expect(commitmentHex(opened as typeof bundle)).toBe(commitmentHex(bundle));

    // Another patient cannot decrypt it.
    expect(openSealedCopy(inspected.envelope, otherSecret)).toBeNull();

    // Tampering with the clinicId or ciphertext fails authentication.
    expect(
      openSealedCopy({ ...inspected.envelope, clinicId: "ff".repeat(32) }, patientSecret),
    ).toBeNull();
  });

  it("fits one encrypted QR code even with both notes at their longest", () => {
    const pub = toHex(patientEncPublic(patientSecret, clinicId));
    const sealed = sealCopy(bundle, pub);
    const qr = qrcode(0, "M");
    qr.addData(sealed);
    qr.make();
    expect(qr.getModuleCount()).toBeLessThanOrEqual(177);
  });

  it("encrypts and decrypts a fallback file with a one-time passphrase", async () => {
    const pass = generatePassphrase();
    expect(pass.length).toBeGreaterThanOrEqual(16);
    const encrypted = await encryptCopyWithPassphrase(bundle, pass, 1_000);
    expect(encrypted).not.toContain("AQ-0042");
    expect(encrypted).not.toContain("Aquin");

    const inspected = inspectCopy(encrypted);
    expect(inspected?.kind).toBe("passphrase");
    if (inspected?.kind !== "passphrase") throw new Error("expected passphrase copy");

    expect(await decryptCopyWithPassphrase(inspected.envelope, "wrong-passphrase")).toBeNull();
    expect(await decryptCopyWithPassphrase(inspected.envelope, pass)).toEqual(bundle);
  });
});
