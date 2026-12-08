/*
  The browser vault: each party's secret and records, kept in this browser's IndexedDB and never
  sent anywhere (doc/PREPROD_UI.md, "Each party's setup").

  Each role (administrator, clinic, patient, researcher) has its own vault, locked with its own
  passphrase: a clinic tablet the patient also uses keeps the clinic's records out of the
  patient's reach, and the other way round. The role's key is derived from the passphrase with
  PBKDF2 (SHA-256, a random salt per role) and is non-extractable: the page can use it while the
  vault is unlocked, but no script can read its bytes, and nothing on disk opens without the
  passphrase. Every entry is encrypted with AES-GCM under its role's key, with its name bound to the
  ciphertext (as additional data), so entries can't be swapped for one another or moved to
  another role.

  Before role vaults, one key made by the browser locked every entry. Those entries move into a
  role's vault when it is created, and the old key is deleted once none is left.

  This protects the data at rest, not from a script running in the page: the page itself must not
  load code from anywhere else.
*/

const DB_NAME = "telesphoros-vault";
const DB_VERSION = 1;
const KEYS = "keys";
const ENTRIES = "entries";
/** The key of the vault before role vaults. */
const LEGACY_KEY = "main";
/** What a role's check value decrypts to: proof that the passphrase is the right one. */
const CHECK = "telesphoros-vault-check";
/** PBKDF2's iterations, as OWASP suggests for SHA-256. */
export const ITERATIONS = 600_000;
/** The shortest passphrase accepted. */
export const MIN_PASSPHRASE = 8;

export const ROLES = ["admin", "clinic", "patient", "researcher"] as const;
export type Role = (typeof ROLES)[number];

export type VaultProblem =
  | "unavailable"
  | "unreadable"
  /** The role has no vault in this browser yet. */
  | "none"
  /** The role already has a vault: unlock it instead. */
  | "exists"
  /** The passphrase doesn't open the role's vault. */
  | "wrong"
  /** The passphrase is shorter than MIN_PASSPHRASE. */
  | "weak"
  /** The file isn't a backup of this role. */
  | "backup";

/** Why a vault can't be used. */
export class VaultError extends Error {
  constructor(
    readonly problem: VaultProblem,
    readonly detail = "",
  ) {
    super(detail ? `${problem}: ${detail}` : problem);
    this.name = "VaultError";
  }
}

/** One role's unlocked vault. Names start with the role and a slash, such as "clinic/visits". */
export type Vault = {
  readonly role: Role;
  /** The value stored under `name`, or undefined. */
  get<T>(name: string): Promise<T | undefined>;
  put(name: string, value: unknown): Promise<void>;
  delete(name: string): Promise<void>;
  /** The names of the role's entries starting with `prefix`, sorted. */
  names(prefix?: string): Promise<string[]>;
  /** Deletes the role's entries and its key record: what was stored can't be recovered. */
  destroy(): Promise<void>;
};

type Sealed = { readonly iv: Uint8Array; readonly data: ArrayBuffer };
/** What a role keeps in the key store: never the key, only how to derive and check it. */
type RoleRecord = {
  readonly salt: Uint8Array;
  readonly iterations: number;
  readonly check: Sealed;
};

/** Where the vault lives: the browser's, or stand-ins for tests. */
export type VaultPlace = {
  readonly idb?: IDBFactory;
  readonly subtle?: SubtleCrypto;
  /** PBKDF2's iterations for a new vault (tests use fewer). */
  readonly iterations?: number;
};

/*
  Values are stored as JSON, with byte arrays and big integers kept as such: secrets are bytes and
  the contract's numbers are bigints.
*/
const replacer = (_key: string, value: unknown) => {
  if (value instanceof Uint8Array) return { $bytes: toHex(value) };
  if (typeof value === "bigint") return { $bigint: value.toString() };
  return value;
};
const reviver = (_key: string, value: unknown) => {
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    const keys = Object.keys(v);
    if (keys.length === 1 && typeof v.$bytes === "string") return fromHex(v.$bytes);
    if (keys.length === 1 && typeof v.$bigint === "string") return BigInt(v.$bigint);
  }
  return value;
};

export const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export function fromHex(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) throw new Error("not hexadecimal");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

const encoder = new TextEncoder();
const recordName = (role: Role) => `role:${role}`;
const roleOf = (name: string): string => name.split("/")[0] ?? "";

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });

function openDb(idb: IDBFactory): Promise<IDBDatabase> {
  const r = idb.open(DB_NAME, DB_VERSION);
  r.onupgradeneeded = () => {
    const db = r.result;
    if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS);
    if (!db.objectStoreNames.contains(ENTRIES)) db.createObjectStore(ENTRIES);
  };
  return request(r);
}

async function place(p: VaultPlace = {}) {
  const idb = p.idb ?? globalThis.indexedDB;
  const subtle = p.subtle ?? globalThis.crypto?.subtle;
  if (!idb) throw new VaultError("unavailable", "no IndexedDB in this browser");
  if (!subtle)
    throw new VaultError("unavailable", "no WebCrypto (the page must be served over HTTPS)");
  try {
    return { db: await openDb(idb), subtle, iterations: p.iterations ?? ITERATIONS };
  } catch (err) {
    throw new VaultError("unavailable", String(err));
  }
}

const getKey = async (db: IDBDatabase, name: string) =>
  request(db.transaction(KEYS).objectStore(KEYS).get(name)) as Promise<unknown>;

/** The role's key from its passphrase: AES-GCM, usable but not extractable. */
async function deriveKey(
  subtle: SubtleCrypto,
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const base = await subtle.importKey(
    "raw",
    encoder.encode(passphrase.normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function seal(subtle: SubtleCrypto, key: CryptoKey, name: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(name) },
    key,
    encoder.encode(JSON.stringify(value, replacer)),
  );
  return { iv, data } satisfies Sealed;
}

/** The value sealed under `name`, or null when `key` doesn't open it. */
async function unseal<T>(
  subtle: SubtleCrypto,
  key: CryptoKey,
  name: string,
  sealed: Sealed,
): Promise<T | null> {
  try {
    const plain = await subtle.decrypt(
      { name: "AES-GCM", iv: sealed.iv as BufferSource, additionalData: encoder.encode(name) },
      key,
      sealed.data,
    );
    return JSON.parse(new TextDecoder().decode(plain), reviver) as T;
  } catch {
    return null;
  }
}

function roleVault(db: IDBDatabase, subtle: SubtleCrypto, role: Role, key: CryptoKey): Vault {
  const store = (mode: IDBTransactionMode = "readonly") =>
    db.transaction(ENTRIES, mode).objectStore(ENTRIES);
  // A vault only reads and writes its own role's entries.
  const own = (name: string) => {
    if (roleOf(name) !== role) throw new Error(`${name} isn't an entry of the ${role}'s vault`);
    return name;
  };
  const names = async (prefix = "") => {
    const all = (await request(store().getAllKeys())) as IDBValidKey[];
    return all
      .filter(
        (k): k is string => typeof k === "string" && roleOf(k) === role && k.startsWith(prefix),
      )
      .sort();
  };
  return {
    role,
    async get<T>(name: string) {
      const sealed = (await request(store().get(own(name)))) as Sealed | undefined;
      if (sealed === undefined) return undefined;
      const value = await unseal<T>(subtle, key, name, sealed);
      if (value === null) throw new VaultError("unreadable", name);
      return value;
    },
    async put(name, value) {
      const sealed = await seal(subtle, key, own(name), value);
      const s = store("readwrite");
      s.put(sealed, name);
      await done(s.transaction);
    },
    async delete(name) {
      const s = store("readwrite");
      s.delete(own(name));
      await done(s.transaction);
    },
    names,
    async destroy() {
      const mine = await names();
      const tx = db.transaction([KEYS, ENTRIES], "readwrite");
      for (const name of mine) tx.objectStore(ENTRIES).delete(name);
      tx.objectStore(KEYS).delete(recordName(role));
      await done(tx);
    },
  };
}

/** Whether `role` has a vault in this browser. */
export async function hasRoleVault(role: Role, p?: VaultPlace): Promise<boolean> {
  const { db } = await place(p);
  return (await getKey(db, recordName(role))) !== undefined;
}

/** The names of every entry in this browser, of every role: names aren't secret, values are. */
export async function entryNames(p?: VaultPlace): Promise<string[]> {
  const { db } = await place(p);
  const all = (await request(
    db.transaction(ENTRIES).objectStore(ENTRIES).getAllKeys(),
  )) as IDBValidKey[];
  return all.filter((k): k is string => typeof k === "string").sort();
}

/**
 * Deletes `role`'s vault without its passphrase, for a forgotten one: its entries can't be read
 * anyway, and the role can start again or restore a backup.
 */
export async function deleteRoleVault(role: Role, p?: VaultPlace): Promise<void> {
  const { db } = await place(p);
  const all = (await request(
    db.transaction(ENTRIES).objectStore(ENTRIES).getAllKeys(),
  )) as IDBValidKey[];
  const tx = db.transaction([KEYS, ENTRIES], "readwrite");
  for (const name of all) {
    if (typeof name === "string" && roleOf(name) === role) tx.objectStore(ENTRIES).delete(name);
  }
  tx.objectStore(KEYS).delete(recordName(role));
  await done(tx);
}

/** Opens `role`'s vault with its passphrase. */
export async function unlockRoleVault(
  role: Role,
  passphrase: string,
  p?: VaultPlace,
): Promise<Vault> {
  const { db, subtle } = await place(p);
  const record = (await getKey(db, recordName(role))) as RoleRecord | undefined;
  if (!record) throw new VaultError("none", role);
  const key = await deriveKey(subtle, passphrase, record.salt, record.iterations);
  if ((await unseal<string>(subtle, key, recordName(role), record.check)) !== CHECK) {
    throw new VaultError("wrong", role);
  }
  return roleVault(db, subtle, role, key);
}

/**
 * Creates `role`'s vault, locked with `passphrase`, and moves into it the role's entries from the
 * vault before role vaults.
 */
export async function createRoleVault(
  role: Role,
  passphrase: string,
  p?: VaultPlace,
): Promise<Vault> {
  if (passphrase.length < MIN_PASSPHRASE) throw new VaultError("weak", String(MIN_PASSPHRASE));
  const { db, subtle, iterations } = await place(p);
  if ((await getKey(db, recordName(role))) !== undefined) throw new VaultError("exists", role);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(subtle, passphrase, salt, iterations);
  const record: RoleRecord = {
    salt,
    iterations,
    check: await seal(subtle, key, recordName(role), CHECK),
  };
  // Two tabs creating the same role at once: only the first record is kept.
  const tx = db.transaction(KEYS, "readwrite");
  let created = false;
  tx.objectStore(KEYS).get(recordName(role)).onsuccess = (e) => {
    if ((e.target as IDBRequest).result !== undefined) return;
    tx.objectStore(KEYS).put(record, recordName(role));
    created = true;
  };
  await done(tx);
  if (!created) throw new VaultError("exists", role);
  const vault = roleVault(db, subtle, role, key);
  await moveLegacyEntries(db, subtle, vault);
  return vault;
}

/** Moves the role's entries sealed with the old browser key into its vault. */
async function moveLegacyEntries(db: IDBDatabase, subtle: SubtleCrypto, vault: Vault) {
  const legacy = await getKey(db, LEGACY_KEY);
  if (!(legacy instanceof CryptoKey)) return;
  const sealedAt = async (name: string) =>
    (await request(db.transaction(ENTRIES).objectStore(ENTRIES).get(name))) as Sealed;
  for (const name of await vault.names()) {
    const value = await unseal<unknown>(subtle, legacy, name, await sealedAt(name));
    // An entry the old key doesn't open is already the role's own.
    if (value !== null) await vault.put(name, value);
  }
  // The old key goes once no entry of any role needs it.
  const all = (await request(
    db.transaction(ENTRIES).objectStore(ENTRIES).getAllKeys(),
  )) as IDBValidKey[];
  for (const name of all) {
    if (typeof name !== "string") continue;
    if ((await unseal<unknown>(subtle, legacy, name, await sealedAt(name))) !== null) return;
  }
  const tx = db.transaction(KEYS, "readwrite");
  tx.objectStore(KEYS).delete(LEGACY_KEY);
  await done(tx);
}

/** A role's entries, encrypted under a passphrase, to keep somewhere safe. */
export type Backup = {
  readonly type: "telesphoros-vault-backup";
  readonly format: 1;
  readonly role: Role;
  readonly salt: string;
  readonly iterations: number;
  readonly iv: string;
  readonly data: string;
};

/**
 * Every entry of `vault`, encrypted under `passphrase` (which may differ from the vault's), as a
 * file to keep: with it and its passphrase, the role's vault can be made again in any browser.
 */
export async function exportBackup(
  vault: Vault,
  passphrase: string,
  p?: VaultPlace,
): Promise<Backup> {
  if (passphrase.length < MIN_PASSPHRASE) throw new VaultError("weak", String(MIN_PASSPHRASE));
  const { subtle, iterations } = await place(p);
  const entries: Record<string, unknown> = {};
  for (const name of await vault.names()) entries[name] = await vault.get(name);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(subtle, passphrase, salt, iterations);
  const sealed = await seal(subtle, key, `backup:${vault.role}`, entries);
  return {
    type: "telesphoros-vault-backup",
    format: 1,
    role: vault.role,
    salt: toHex(salt),
    iterations,
    iv: toHex(sealed.iv),
    data: toHex(new Uint8Array(sealed.data)),
  };
}

/** Reads a backup file's text: the backup, or null when it isn't one of `role`. */
export function readBackup(text: string, role: Role): Backup | null {
  try {
    const b = JSON.parse(text) as Partial<Backup>;
    const ok =
      b.type === "telesphoros-vault-backup" &&
      b.format === 1 &&
      b.role === role &&
      typeof b.iterations === "number" &&
      [b.salt, b.iv, b.data].every((v) => typeof v === "string" && /^(?:[0-9a-f]{2})+$/.test(v));
    return ok ? (b as Backup) : null;
  } catch {
    return null;
  }
}

/**
 * Makes `backup.role`'s vault again from a backup and its passphrase. The vault is locked with the
 * same passphrase. The role must have no vault in this browser. When `verify` is provided, it must
 * accept the decrypted entries before the vault is created (used to verify an admin backup's secret
 * against the contract's sealed administrator hash).
 */
export async function restoreBackup(
  backup: Backup,
  passphrase: string,
  p?: VaultPlace,
  verify?: (entries: Record<string, unknown>) => boolean,
): Promise<Vault> {
  const { subtle } = await place(p);
  const key = await deriveKey(subtle, passphrase, fromHex(backup.salt), backup.iterations);
  const entries = await unseal<Record<string, unknown>>(subtle, key, `backup:${backup.role}`, {
    iv: fromHex(backup.iv),
    data: fromHex(backup.data).buffer as ArrayBuffer,
  });
  if (entries === null) throw new VaultError("wrong", backup.role);
  if (verify && !verify(entries)) throw new VaultError("backup", backup.role);
  const vault = await createRoleVault(backup.role, passphrase, p);
  for (const [name, value] of Object.entries(entries)) {
    if (roleOf(name) === backup.role) await vault.put(name, value);
  }
  return vault;
}

/**
 * The vault before role vaults, for tests of the move: entries sealed with one key the browser
 * made and kept.
 */
export async function legacyPut(name: string, value: unknown, p?: VaultPlace): Promise<void> {
  const { db, subtle } = await place(p);
  let key = await getKey(db, LEGACY_KEY);
  if (!(key instanceof CryptoKey)) {
    key = await subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const tx = db.transaction(KEYS, "readwrite");
    tx.objectStore(KEYS).put(key, LEGACY_KEY);
    await done(tx);
  }
  const sealed = await seal(subtle, key as CryptoKey, name, value);
  const tx = db.transaction(ENTRIES, "readwrite");
  tx.objectStore(ENTRIES).put(sealed, name);
  await done(tx);
}
