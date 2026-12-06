/*
  The patient's copy of a visit: everything they need to prove facts about it, and to read it.
  It is the clinic's bundle (backend/src/storage/bundle.ts): the full visit, the clinic's ID, the
  patient's pseudonym and the salt.

  To keep the medical record private in transit (QR code or file):
  - Patient cards carry both the per-clinic pseudonym and a per-clinic X25519 public encryption
    key derived deterministically from the patient's secret and the clinic's ID (`tpc1.<ref>.<pub>`),
    so two clinics still cannot link the same patient, and vault backups still open past visits.
  - With that public key, the clinic encrypts both the QR code and the file directly for that
    patient (ephemeral X25519 + HKDF-SHA256 + AES-256-GCM). No one else can read a byte, and the
    patient's unlocked vault opens it without any extra password.
  - For visits recorded before card keys (no public key saved), file export encrypts with a
    one-time passphrase (PBKDF2-SHA256 + AES-256-GCM), so no plaintext file is ever downloaded.
*/
import { gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { SYNTHETIC_NOTICE, type Visit } from "@telesphoros/backend/data/synthetic";
import { commitmentOf, type VisitBundle } from "@telesphoros/backend/storage/bundle";
import { fromHex, ITERATIONS, toHex } from "./vault";

const TYPE = "telesphoros-visit";
const PLAIN_FORMAT = 1;
const ENCRYPTED_FORMAT = 2;
const CARD_PREFIX = "tpc1";

const enc = new TextEncoder();
const dec = new TextDecoder();
const CARD_KEY_INFO = enc.encode("telesphoros-visit-enc-v1");
const SEAL_INFO = enc.encode("telesphoros-visit-seal-v2");

export type VisitCopy = {
  readonly type: typeof TYPE;
  readonly format: typeof PLAIN_FORMAT;
} & VisitBundle;

export type SealedCopy = {
  readonly type: typeof TYPE;
  readonly format: typeof ENCRYPTED_FORMAT;
  readonly enc: "x25519";
  readonly clinicId: string;
  readonly epk: string;
  readonly iv: string;
  readonly ct: string;
};

export type PassphraseCopy = {
  readonly type: typeof TYPE;
  readonly format: typeof ENCRYPTED_FORMAT;
  readonly enc: "passphrase";
  readonly salt: string;
  readonly iterations: number;
  readonly iv: string;
  readonly ct: string;
};

export type InspectedCopy =
  | { readonly kind: "plain"; readonly bundle: VisitBundle }
  | { readonly kind: "sealed"; readonly envelope: SealedCopy }
  | { readonly kind: "passphrase"; readonly envelope: PassphraseCopy };

export type PatientCard = {
  readonly patientRef: string;
  readonly encPub: string | null;
};

const HEX64 = /^[0-9a-f]{64}$/;
const isHex64 = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);

const toBase64Url = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};

const fromBase64Url = (s: string): Uint8Array | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
    const bin = atob(s.replaceAll("-", "+").replaceAll("_", "/") + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
};

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** Per-clinic X25519 private encryption key derived from the patient's secret and the clinic ID. */
export function patientEncSecret(secret: Uint8Array, clinicId: Uint8Array): Uint8Array {
  return hkdf(sha256, secret, clinicId, CARD_KEY_INFO, 32);
}

/** Per-clinic X25519 public encryption key shown on the patient's card for that clinic. */
export function patientEncPublic(secret: Uint8Array, clinicId: Uint8Array): Uint8Array {
  return x25519.getPublicKey(patientEncSecret(secret, clinicId));
}

/** Encodes a patient's card for one clinic: their pseudonym plus per-clinic encryption key. */
export function makePatientCard(patientRefHex: string, encPub: Uint8Array): string {
  return `${CARD_PREFIX}.${patientRefHex}.${toHex(encPub)}`;
}

/** Parses a patient card (`tpc1.<ref>.<pub>`) or a legacy 64-hex pseudonym. Null if invalid. */
export function parsePatientCard(raw: string): PatientCard | null {
  const text = raw.trim().toLowerCase();
  if (HEX64.test(text)) return { patientRef: text, encPub: null };
  const parts = text.split(".");
  if (
    parts.length === 3 &&
    parts[0] === CARD_PREFIX &&
    HEX64.test(parts[1] ?? "") &&
    HEX64.test(parts[2] ?? "")
  ) {
    return { patientRef: parts[1] as string, encPub: parts[2] as string };
  }
  return null;
}

function validateBundle(raw: Partial<VisitBundle> | null | undefined): VisitBundle | null {
  if (!raw || !isHex64(raw.clinicId) || !isHex64(raw.patientRef) || !isHex64(raw.salt)) return null;
  const v = raw.visit as Visit | undefined;
  if (v?.synthetic !== true || typeof v.visitDate !== "string" || !v.triage || !v.labs) return null;
  const bundle: VisitBundle = {
    visit: v,
    clinicId: raw.clinicId,
    patientRef: raw.patientRef,
    salt: raw.salt,
  };
  try {
    commitmentOf(bundle);
  } catch {
    return null;
  }
  return bundle;
}

/** The legacy plaintext copy as text. */
export const encodeCopy = (bundle: VisitBundle): string =>
  JSON.stringify({ type: TYPE, format: PLAIN_FORMAT, ...bundle });

/** Decodes a legacy plaintext visit copy, or null when the text isn't one. */
export function decodeCopy(text: string): VisitBundle | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const c = parsed as Partial<VisitCopy> | null;
  if (!c || c.type !== TYPE || c.format !== PLAIN_FORMAT) return null;
  return validateBundle(c);
}

/**
 * Packs a visit bundle compactly (raw 32-byte patientRef + 32-byte salt + field tuple) so the
 * encrypted copy still fits in one QR code even when both notes are at their 500-character maximum.
 */
function packBundle(bundle: VisitBundle): Uint8Array {
  const v = bundle.visit;
  const tuple = [
    v.clinic,
    v.visitDate,
    v.patient.syntheticId,
    v.patient.age,
    v.patient.sex,
    v.patient.language,
    v.triage.heartRate,
    v.triage.oxygen,
    v.triage.respiratoryRate,
    v.triage.systolic,
    v.triage.diastolic,
    v.triage.temperatureC,
    v.triage.bmi,
    v.labs.hematocrit,
    v.labs.glucose,
    v.labs.hdl,
    v.labs.ldl,
    v.labs.hemoglobin,
    v.labs.creatinine,
    v.attachments.ecg,
    v.attachments.otoscope,
  ];
  return concat(
    fromHex(bundle.patientRef),
    fromHex(bundle.salt),
    enc.encode(JSON.stringify(tuple)),
  );
}

function unpackBundle(bytes: Uint8Array, clinicId: string): VisitBundle | null {
  if (bytes.length < 65) return null;
  const patientRef = toHex(bytes.subarray(0, 32));
  const salt = toHex(bytes.subarray(32, 64));
  let tuple: unknown;
  try {
    tuple = JSON.parse(dec.decode(bytes.subarray(64)));
  } catch {
    return null;
  }
  if (!Array.isArray(tuple) || tuple.length !== 21) return null;
  const [
    clinic,
    visitDate,
    syntheticId,
    age,
    sex,
    language,
    heartRate,
    oxygen,
    respiratoryRate,
    systolic,
    diastolic,
    temperatureC,
    bmi,
    hematocrit,
    glucose,
    hdl,
    ldl,
    hemoglobin,
    creatinine,
    ecg,
    otoscope,
  ] = tuple;
  const visit: Visit = {
    synthetic: true,
    notice: SYNTHETIC_NOTICE,
    clinic,
    visitDate,
    flow: ["nurse", "triage", "doctor"],
    patient: { syntheticId, age, sex, language },
    triage: { heartRate, oxygen, respiratoryRate, systolic, diastolic, temperatureC, bmi },
    labs: { hematocrit, glucose, hdl, ldl, hemoglobin, creatinine },
    attachments: { ecg, otoscope },
  };
  return validateBundle({ visit, clinicId, patientRef, salt });
}

/** Encrypts a visit copy to the patient's per-clinic X25519 public key (for QR or file). */
export function sealCopy(bundle: VisitBundle, patientEncPubHex: string): string {
  const clinicBytes = fromHex(bundle.clinicId);
  const recipientPub = fromHex(patientEncPubHex);
  const ephSk = crypto.getRandomValues(new Uint8Array(32));
  const ephPk = x25519.getPublicKey(ephSk);
  const shared = x25519.getSharedSecret(ephSk, recipientPub);
  const key = hkdf(sha256, shared, concat(clinicBytes, ephPk, recipientPub), SEAL_INFO, 32);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(`${TYPE}:${ENCRYPTED_FORMAT}:${bundle.clinicId}`);
  const ct = gcm(key, iv, aad).encrypt(packBundle(bundle));
  const envelope: SealedCopy = {
    type: TYPE,
    format: ENCRYPTED_FORMAT,
    enc: "x25519",
    clinicId: bundle.clinicId,
    epk: toBase64Url(ephPk),
    iv: toBase64Url(iv),
    ct: toBase64Url(ct),
  };
  return JSON.stringify(envelope);
}

/** Decrypts an X25519-sealed visit copy with the patient's secret. Null if for another patient. */
export function openSealedCopy(
  envelope: SealedCopy,
  patientSecret: Uint8Array,
): VisitBundle | null {
  const epk = fromBase64Url(envelope.epk);
  const iv = fromBase64Url(envelope.iv);
  const ct = fromBase64Url(envelope.ct);
  if (epk?.length !== 32 || iv?.length !== 12 || !ct || ct.length < 16) return null;
  try {
    const clinicBytes = fromHex(envelope.clinicId);
    const mySk = patientEncSecret(patientSecret, clinicBytes);
    const myPk = x25519.getPublicKey(mySk);
    const shared = x25519.getSharedSecret(mySk, epk);
    const key = hkdf(sha256, shared, concat(clinicBytes, epk, myPk), SEAL_INFO, 32);
    const aad = enc.encode(`${TYPE}:${ENCRYPTED_FORMAT}:${envelope.clinicId}`);
    const plain = gcm(key, iv, aad).decrypt(ct);
    return unpackBundle(plain, envelope.clinicId);
  } catch {
    return null;
  }
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usage: KeyUsage,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

/** Encrypts a visit copy with a one-time passphrase (fallback for visits without a card key). */
export async function encryptCopyWithPassphrase(
  bundle: VisitBundle,
  passphrase: string,
  iterations = ITERATIONS,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePassphraseKey(passphrase, salt, iterations, "encrypt");
  const aad = enc.encode(`${TYPE}:${ENCRYPTED_FORMAT}:passphrase`);
  const payload = enc.encode(JSON.stringify(bundle));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, payload),
  );
  const envelope: PassphraseCopy = {
    type: TYPE,
    format: ENCRYPTED_FORMAT,
    enc: "passphrase",
    salt: toBase64Url(salt),
    iterations,
    iv: toBase64Url(iv),
    ct: toBase64Url(ct),
  };
  return JSON.stringify(envelope);
}

/** Decrypts a passphrase-encrypted visit copy. Null if the passphrase is wrong or data is bad. */
export async function decryptCopyWithPassphrase(
  envelope: PassphraseCopy,
  passphrase: string,
): Promise<VisitBundle | null> {
  const salt = fromBase64Url(envelope.salt);
  const iv = fromBase64Url(envelope.iv);
  const ct = fromBase64Url(envelope.ct);
  if (
    salt?.length !== 16 ||
    iv?.length !== 12 ||
    !ct ||
    ct.length < 16 ||
    !Number.isInteger(envelope.iterations) ||
    envelope.iterations < 1
  ) {
    return null;
  }
  try {
    const key = await derivePassphraseKey(passphrase, salt, envelope.iterations, "decrypt");
    const aad = enc.encode(`${TYPE}:${ENCRYPTED_FORMAT}:passphrase`);
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad },
        key,
        ct as BufferSource,
      ),
    );
    const parsed = JSON.parse(dec.decode(plain)) as Partial<VisitBundle>;
    return validateBundle(parsed);
  } catch {
    return null;
  }
}

/** An easy-to-read one-time passphrase (~80 bits, no ambiguous 0/O/1/l/I characters). */
export function generatePassphrase(): string {
  const alphabet = "23456789abcdefghjkmnpqrstuvwxyz";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

/** Classifies text from a QR scan or file as plaintext, public-key sealed, or passphrase-locked. */
export function inspectCopy(text: string): InspectedCopy | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const c = parsed as Record<string, unknown>;
  if (c.type !== TYPE) return null;
  if (c.format === PLAIN_FORMAT) {
    const bundle = validateBundle(c as Partial<VisitBundle>);
    return bundle ? { kind: "plain", bundle } : null;
  }
  if (c.format === ENCRYPTED_FORMAT && c.enc === "x25519") {
    if (
      isHex64(c.clinicId) &&
      typeof c.epk === "string" &&
      typeof c.iv === "string" &&
      typeof c.ct === "string"
    ) {
      return { kind: "sealed", envelope: c as unknown as SealedCopy };
    }
    return null;
  }
  if (c.format === ENCRYPTED_FORMAT && c.enc === "passphrase") {
    if (
      typeof c.salt === "string" &&
      typeof c.iterations === "number" &&
      typeof c.iv === "string" &&
      typeof c.ct === "string"
    ) {
      return { kind: "passphrase", envelope: c as unknown as PassphraseCopy };
    }
    return null;
  }
  return null;
}

/** The visit's commitment on the ledger, in hex: its identifier everywhere in the page. */
export const commitmentHex = (bundle: VisitBundle): string => toHex(commitmentOf(bundle));
