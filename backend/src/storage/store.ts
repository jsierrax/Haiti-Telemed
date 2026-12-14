/**
 * Encrypted off-chain storage for visit bundles. In the MVP a local folder stands in for Iagon;
 * the RecordStore interface is what an Iagon client would implement later.
 *
 * Each bundle is encrypted with XChaCha20-Poly1305 under the clinic's 32-byte key, with a fresh
 * random 24-byte nonce. The file's ID is bound to the ciphertext as associated data, so a file
 * renamed or swapped for another fails to decrypt.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import type { VisitBundle } from "./bundle.js";

const NONCE_BYTES = 24;
const FORMAT = "telesphoros-bundle-v1";

/** Where encrypted visit bundles live. A local folder now, Iagon later. */
export interface RecordStore {
  /** Encrypts and stores a bundle; returns its ID, which reveals nothing about the patient. */
  put(bundle: VisitBundle): string;
  /** Reads and decrypts a bundle. Fails if the file was changed, renamed or swapped. */
  get(id: string): VisitBundle;
  /** IDs of every stored bundle. */
  list(): string[];
  /** The stored bytes of a bundle, exactly as they are on disk (what a thief would get). */
  raw(id: string): Uint8Array;
}

export function encryptBundle(key: Uint8Array, id: string, bundle: VisitBundle): Uint8Array {
  const nonce = randomBytes(NONCE_BYTES);
  const plaintext = utf8ToBytes(JSON.stringify(bundle));
  const sealed = xchacha20poly1305(key, nonce, utf8ToBytes(`${FORMAT}:${id}`)).encrypt(plaintext);
  const out = new Uint8Array(NONCE_BYTES + sealed.length);
  out.set(nonce);
  out.set(sealed, NONCE_BYTES);
  return out;
}

export function decryptBundle(key: Uint8Array, id: string, bytes: Uint8Array): VisitBundle {
  const nonce = bytes.subarray(0, NONCE_BYTES);
  const sealed = bytes.subarray(NONCE_BYTES);
  const plaintext = xchacha20poly1305(key, nonce, utf8ToBytes(`${FORMAT}:${id}`)).decrypt(sealed);
  return JSON.parse(new TextDecoder().decode(plaintext)) as VisitBundle;
}

/** A RecordStore in a local folder: one encrypted file per visit, named by a random ID. */
export class FolderStore implements RecordStore {
  constructor(
    private readonly dir: string,
    private readonly key: Uint8Array,
  ) {
    if (key.length !== 32) throw new Error("the clinic key must be 32 bytes");
    mkdirSync(dir, { recursive: true });
  }

  private file(id: string): string {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`not a bundle ID: ${id}`);
    return join(this.dir, `${id}.bundle`);
  }

  put(bundle: VisitBundle): string {
    const id = randomUUID();
    writeFileSync(this.file(id), encryptBundle(this.key, id, bundle));
    return id;
  }

  get(id: string): VisitBundle {
    return decryptBundle(this.key, id, this.raw(id));
  }

  list(): string[] {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith(".bundle"))
      .map((f) => f.slice(0, -".bundle".length))
      .sort();
  }

  raw(id: string): Uint8Array {
    return new Uint8Array(readFileSync(this.file(id)));
  }
}

/**
 * The clinic's storage key, created on first use. DEMO ONLY: a key file next to the data. Real
 * key management (who holds keys, backup, recovery when a tablet is lost) is an open question for
 * the Iagon team and the clinics.
 */
export function clinicKey(file: string): Uint8Array {
  if (existsSync(file)) return new Uint8Array(readFileSync(file));
  const key = randomBytes(32);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, key, { mode: 0o600 });
  return key;
}
