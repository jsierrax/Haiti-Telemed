/*
  Local clinic staff accounts for station logins (doc/CLINIC_WORKFLOW.md, "Phase 2").
  PINs are hashed with PBKDF2-SHA256 and a random salt before storage in `clinic/staff`.
  Staff names and PINs never leave the clinic and never appear on the Midnight ledger.
*/
import { fromHex, toHex } from "../vault";
import type { StationRole } from "./drafts";

export const MIN_PIN_LENGTH = 4;
export const STAFF_VAULT_KEY = "clinic/staff";
export const PIN_ITERATIONS = 100_000;

export type StaffAccount = {
  readonly id: string;
  readonly name: string;
  readonly role: StationRole;
  readonly salt: string;
  readonly pinHash: string;
  readonly iterations: number;
  readonly createdAt: string;
};

const enc = new TextEncoder();

async function derivePinHash(
  pin: string,
  salt: Uint8Array,
  iterations: number,
  subtle: SubtleCrypto = crypto.subtle,
): Promise<string> {
  const base = await subtle.importKey("raw", enc.encode(pin.trim()), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    base,
    256,
  );
  return toHex(new Uint8Array(bits));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Creates a local staff account with a salted PBKDF2 PIN hash. */
export async function createStaffAccount(params: {
  name: string;
  role: StationRole;
  pin: string;
  iterations?: number;
  subtle?: SubtleCrypto;
}): Promise<StaffAccount> {
  const cleanName = params.name.trim();
  const cleanPin = params.pin.trim();
  if (cleanName === "" || cleanName.length > 60) throw new Error("invalid staff name");
  if (cleanPin.length < MIN_PIN_LENGTH) throw new Error("pin too short");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = params.iterations ?? PIN_ITERATIONS;
  const pinHash = await derivePinHash(cleanPin, salt, iterations, params.subtle);
  return {
    id: toHex(crypto.getRandomValues(new Uint8Array(8))),
    name: cleanName,
    role: params.role,
    salt: toHex(salt),
    pinHash,
    iterations,
    createdAt: new Date().toISOString(),
  };
}

/** Verifies a staff member's PIN in constant time. */
export async function verifyStaffPin(
  account: StaffAccount,
  pin: string,
  subtle: SubtleCrypto = crypto.subtle,
): Promise<boolean> {
  const cleanPin = pin.trim();
  if (cleanPin === "") return false;
  const computed = await derivePinHash(cleanPin, fromHex(account.salt), account.iterations, subtle);
  return constantTimeEqual(computed, account.pinHash);
}
