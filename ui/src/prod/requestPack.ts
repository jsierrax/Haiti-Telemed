/*
  Welcome-desk Researcher Request Pack (doc/CLINIC_WORKFLOW.md, "Phase 4").
  A researcher exports a batch of pre-opened single-use request codes (`tsr1.<study>.<secret>`)
  without ever including their researcher secret; the clinic's welcome desk imports the pack and
  dispenses one unused QR code per patient.

  Security & accreditation:
  - Every code in a pack can be verified directly against the Midnight public ledger
    (`verifyRequestPackOnLedger`): only an HRDF-approved researcher can insert a `requestKey` into
    `ledger.requests` via `openRequest`, and only HRDF can open `ledger.studies`.
  - Optionally, a researcher can encrypt the exported pack with a shared passphrase
    (PBKDF2-SHA256 + AES-256-GCM, format 2) so codes cannot be stolen or burned in transit.
*/
import {
  type Ledger,
  pureCircuits,
} from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { parseRequestCode } from "../lib/requestCode";
import { fromHex, ITERATIONS } from "./vault";

const TYPE = "telesphoros-request-pack";
const PLAIN_FORMAT = 1;
const ENCRYPTED_FORMAT = 2;
const HEX64 = /^[0-9a-f]{64}$/;
const enc = new TextEncoder();
const dec = new TextDecoder();

export type RequestPack = {
  readonly type: typeof TYPE;
  readonly format: typeof PLAIN_FORMAT;
  readonly study: string;
  readonly studyName: string;
  readonly createdAt: string;
  readonly codes: readonly string[];
};

export type EncryptedRequestPack = {
  readonly type: typeof TYPE;
  readonly format: typeof ENCRYPTED_FORMAT;
  readonly enc: "passphrase";
  readonly salt: string;
  readonly iterations: number;
  readonly iv: string;
  readonly ct: string;
};

export type InspectedRequestPack =
  | { readonly kind: "plain"; readonly pack: RequestPack }
  | { readonly kind: "encrypted"; readonly envelope: EncryptedRequestPack };

export type StoredDispenserPack = {
  readonly id: string;
  readonly study: string;
  readonly studyName: string;
  readonly importedAt: string;
  readonly codes: readonly string[];
  /** Codes explicitly marked as handed out by the welcome desk ("Next patient"). */
  readonly dispensed: readonly string[];
  /** True once every code and the study were verified on the Midnight ledger. */
  readonly verifiedOnLedger?: boolean;
};

export type PackLedgerCheck = {
  readonly studyOnLedger: boolean;
  readonly verifiedCodes: readonly string[];
  readonly unverifiedCodes: readonly string[];
  readonly answeredCodes: readonly string[];
};

export const DISPENSER_VAULT_KEY = "clinic/requestPacks";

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

async function derivePackKey(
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

/** Builds a validated Request Pack containing only normalized `tsr1.<study>.<secret>` codes. */
export function makeRequestPack(params: {
  study: string;
  studyName: string;
  codes: readonly string[];
  now?: string;
}): RequestPack {
  const study = params.study.trim().toLowerCase();
  if (!HEX64.test(study)) throw new Error("invalid study id");
  const unique = new Set<string>();
  for (const raw of params.codes) {
    const parsed = parseRequestCode(raw);
    if (parsed && parsed.study === study) {
      unique.add(`tsr1.${parsed.study}.${parsed.requestSecret}`);
    }
  }
  return {
    type: TYPE,
    format: PLAIN_FORMAT,
    study,
    studyName: params.studyName.trim() || study.slice(0, 12),
    createdAt: params.now ?? new Date().toISOString(),
    codes: [...unique],
  };
}

/** Parses and validates a plain Request Pack JSON file. Returns null if malformed or empty. */
export function parseRequestPack(text: string): RequestPack | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.type !== TYPE || obj.format !== PLAIN_FORMAT) return null;
  if (typeof obj.study !== "string" || !HEX64.test(obj.study.toLowerCase())) return null;
  if (typeof obj.studyName !== "string" || obj.studyName.trim() === "") return null;
  if (!Array.isArray(obj.codes)) return null;
  const study = obj.study.toLowerCase();
  const validCodes: string[] = [];
  const seen = new Set<string>();
  for (const item of obj.codes) {
    if (typeof item !== "string") return null;
    const req = parseRequestCode(item);
    if (!req || req.study !== study) return null;
    const normalized = `tsr1.${req.study}.${req.requestSecret}`;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      validCodes.push(normalized);
    }
  }
  if (validCodes.length === 0) return null;
  return {
    type: TYPE,
    format: PLAIN_FORMAT,
    study,
    studyName: obj.studyName.trim(),
    createdAt: typeof obj.createdAt === "string" ? obj.createdAt : new Date().toISOString(),
    codes: validCodes,
  };
}

/** Classifies a Request Pack file as plain (format 1) or passphrase-encrypted (format 2). */
export function inspectRequestPack(text: string): InspectedRequestPack | null {
  const plain = parseRequestPack(text);
  if (plain) return { kind: "plain", pack: plain };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Partial<EncryptedRequestPack>;
  if (
    o.type === TYPE &&
    o.format === ENCRYPTED_FORMAT &&
    o.enc === "passphrase" &&
    typeof o.salt === "string" &&
    typeof o.iterations === "number" &&
    Number.isInteger(o.iterations) &&
    o.iterations >= 1 &&
    typeof o.iv === "string" &&
    typeof o.ct === "string"
  ) {
    return { kind: "encrypted", envelope: o as EncryptedRequestPack };
  }
  return null;
}

/** Encrypts a Request Pack with a shared passphrase (PBKDF2-SHA256 + AES-256-GCM). */
export async function encryptRequestPack(
  pack: RequestPack,
  passphrase: string,
  iterations = ITERATIONS,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePackKey(passphrase, salt, iterations, "encrypt");
  const aad = enc.encode(`${TYPE}:${ENCRYPTED_FORMAT}:passphrase`);
  const payload = enc.encode(JSON.stringify(pack));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, payload),
  );
  const envelope: EncryptedRequestPack = {
    type: TYPE,
    format: ENCRYPTED_FORMAT,
    enc: "passphrase",
    salt: toBase64Url(salt),
    iterations,
    iv: toBase64Url(iv),
    ct: toBase64Url(ct),
  };
  return JSON.stringify(envelope, null, 2);
}

/** Decrypts a passphrase-encrypted Request Pack. Returns null on wrong passphrase or tampered data. */
export async function decryptRequestPack(
  envelope: EncryptedRequestPack,
  passphrase: string,
): Promise<RequestPack | null> {
  const salt = fromBase64Url(envelope.salt);
  const iv = fromBase64Url(envelope.iv);
  const ct = fromBase64Url(envelope.ct);
  if (salt?.length !== 16 || iv?.length !== 12 || !ct || ct.length < 16) return null;
  try {
    const key = await derivePackKey(passphrase, salt, envelope.iterations, "decrypt");
    const aad = enc.encode(`${TYPE}:${ENCRYPTED_FORMAT}:passphrase`);
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
        key,
        ct as BufferSource,
      ),
    );
    return parseRequestPack(dec.decode(plain));
  } catch {
    return null;
  }
}

/**
 * Verifies a Request Pack against the Midnight public ledger:
 * - Confirms the study exists in `ledger.studies` (opened by HRDF).
 * - Confirms every code's `requestKey` exists in `ledger.requests` (opened by an HRDF-accredited
 *   researcher via `openRequest`'s Merkle membership proof).
 * - Flags any code already answered in `ledger.answers`.
 */
export function verifyRequestPackOnLedger(
  pack: Pick<RequestPack, "study" | "codes">,
  ledger: Ledger,
): PackLedgerCheck {
  const studyBytes = fromHex(pack.study);
  const studyOnLedger = ledger.studies.member(studyBytes);
  const verifiedCodes: string[] = [];
  const unverifiedCodes: string[] = [];
  const answeredCodes: string[] = [];
  for (const code of pack.codes) {
    const parsed = parseRequestCode(code);
    if (!parsed || parsed.study !== pack.study) {
      unverifiedCodes.push(code);
      continue;
    }
    const key = pureCircuits.requestKey(fromHex(parsed.requestSecret), studyBytes);
    if (ledger.requests.member(key)) verifiedCodes.push(code);
    else unverifiedCodes.push(code);
    if (ledger.answers.member(key)) answeredCodes.push(code);
  }
  return { studyOnLedger, verifiedCodes, unverifiedCodes, answeredCodes };
}

/**
 * Picks the next unused request code from `pack`, skipping codes already marked dispensed,
 * already answered on the public ledger, or (when `verifiedCodes` is provided) not opened on-chain.
 */
export function nextAvailableCode(
  pack: StoredDispenserPack,
  answeredCodes: ReadonlySet<string> = new Set(),
  verifiedCodes?: ReadonlySet<string>,
): { code: string | null; remaining: number } {
  const spent = new Set(pack.dispensed);
  const available = pack.codes.filter(
    (c) =>
      !spent.has(c) &&
      !answeredCodes.has(c) &&
      (verifiedCodes === undefined || verifiedCodes.has(c)),
  );
  return { code: available[0] ?? null, remaining: available.length };
}
