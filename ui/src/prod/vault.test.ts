// @vitest-environment node
// Node has WebCrypto; fake-indexeddb stands in for the browser's IndexedDB. The real browser is
// checked by the Playwright tests (e2e/).
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import {
  createRoleVault,
  deleteRoleVault,
  entryNames,
  exportBackup,
  fromHex,
  hasRoleVault,
  legacyPut,
  readBackup,
  restoreBackup,
  toHex,
  unlockRoleVault,
  VaultError,
  type VaultPlace,
} from "./vault";

const PASS = "a long synthetic passphrase";
const fresh = (): VaultPlace => ({ idb: new IDBFactory(), iterations: 1_000 });

/** The raw stores of the vault's database, as anyone with a copy of the disk would see them. */
async function raw(idb: IDBFactory) {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const r = idb.open("telesphoros-vault");
    r.onsuccess = () => resolve(r.result);
  });
  const all = (store: string) =>
    new Promise<{ keys: IDBValidKey[]; values: unknown[] }>((resolve) => {
      const tx = db.transaction(store);
      const keys = tx.objectStore(store).getAllKeys();
      const values = tx.objectStore(store).getAll();
      tx.oncomplete = () => resolve({ keys: keys.result, values: values.result });
    });
  return { db, keys: await all("keys"), entries: await all("entries") };
}

describe("a vault per role", () => {
  it("stores bytes, big integers and nested values", async () => {
    const vault = await createRoleVault("patient", PASS, fresh());
    const value = { secret: new Uint8Array([0, 1, 254, 255]), salt: 2n ** 200n, list: [1, "a"] };
    await vault.put("patient/secret", value);
    expect(await vault.get("patient/secret")).toEqual(value);
    expect(await vault.get("patient/none")).toBeUndefined();
  });

  it("keeps only ciphertext, and never the key: only its salt and a check value", async () => {
    const p = fresh();
    const vault = await createRoleVault("clinic", PASS, p);
    await vault.put("clinic/identity", { note: "PLAINTEXT-MARKER" });
    const { keys, entries } = await raw(p.idb as IDBFactory);
    const sealed = entries.values[0] as { iv: Uint8Array; data: ArrayBuffer };
    expect(new TextDecoder().decode(sealed.data)).not.toContain("PLAINTEXT-MARKER");
    expect(keys.keys).toEqual(["role:clinic"]);
    expect(keys.values.some((v) => v instanceof CryptoKey)).toBe(false);
    expect(JSON.stringify(keys.values)).not.toContain(PASS);
  });

  it("opens again with the passphrase, and not with another", async () => {
    const p = fresh();
    await (await createRoleVault("admin", PASS, p)).put("admin/secret", "s");
    expect(await (await unlockRoleVault("admin", PASS, p)).get("admin/secret")).toBe("s");
    await expect(unlockRoleVault("admin", `${PASS}!`, p)).rejects.toEqual(
      new VaultError("wrong", "admin"),
    );
  });

  it("doesn't open one role's entries with another role's passphrase", async () => {
    const p = fresh();
    const clinic = await createRoleVault("clinic", "the clinic's passphrase", p);
    await clinic.put("clinic/visits", ["a record"]);
    await createRoleVault("patient", "the patient's passphrase", p);
    await expect(unlockRoleVault("clinic", "the patient's passphrase", p)).rejects.toMatchObject({
      problem: "wrong",
    });
    const patient = await unlockRoleVault("patient", "the patient's passphrase", p);
    // A role's vault doesn't even address another role's entries.
    await expect(patient.get("clinic/visits")).rejects.toThrow("isn't an entry");
    expect(await patient.names()).toEqual([]);
  });

  it("refuses an entry moved to another name", async () => {
    const p = fresh();
    const vault = await createRoleVault("patient", PASS, p);
    await vault.put("patient/secret", "one");
    const { db } = await raw(p.idb as IDBFactory);
    await new Promise<void>((resolve) => {
      const tx = db.transaction("entries", "readwrite");
      const store = tx.objectStore("entries");
      store.get("patient/secret").onsuccess = (e) => {
        store.put((e.target as IDBRequest).result, "patient/visits");
      };
      tx.oncomplete = () => resolve();
    });
    await expect(vault.get("patient/visits")).rejects.toEqual(
      new VaultError("unreadable", "patient/visits"),
    );
  });

  it("refuses a short passphrase, and a second vault for the same role", async () => {
    const p = fresh();
    await expect(createRoleVault("admin", "short", p)).rejects.toMatchObject({ problem: "weak" });
    await createRoleVault("admin", PASS, p);
    await expect(createRoleVault("admin", PASS, p)).rejects.toMatchObject({ problem: "exists" });
    await expect(unlockRoleVault("clinic", PASS, p)).rejects.toMatchObject({ problem: "none" });
  });

  it("lists, deletes and destroys only the role's own entries", async () => {
    const p = fresh();
    const patient = await createRoleVault("patient", PASS, p);
    const clinic = await createRoleVault("clinic", PASS, p);
    await patient.put("patient/visit/2", 2);
    await patient.put("patient/visit/1", 1);
    await clinic.put("clinic/identity", 3);
    expect(await patient.names("patient/visit")).toEqual(["patient/visit/1", "patient/visit/2"]);
    await patient.delete("patient/visit/1");
    expect(await entryNames(p)).toEqual(["clinic/identity", "patient/visit/2"]);
    await patient.destroy();
    expect(await hasRoleVault("patient", p)).toBe(false);
    expect(await entryNames(p)).toEqual(["clinic/identity"]);
  });

  it("deletes a role's vault without its passphrase, for a forgotten one", async () => {
    const p = fresh();
    await (await createRoleVault("researcher", PASS, p)).put("researcher/secret", "s");
    await deleteRoleVault("researcher", p);
    expect(await hasRoleVault("researcher", p)).toBe(false);
    expect(await entryNames(p)).toEqual([]);
  });

  it("moves the role's entries from the vault before role vaults, then drops the old key", async () => {
    const p = fresh();
    await legacyPut("clinic/identity", { site: "Aquin" }, p);
    await legacyPut("patient/secret", "p", p);
    const clinic = await createRoleVault("clinic", PASS, p);
    expect(await clinic.get("clinic/identity")).toEqual({ site: "Aquin" });
    // The patient's entry still needs the old key.
    expect((await raw(p.idb as IDBFactory)).keys.keys).toContain("main");
    const patient = await createRoleVault("patient", "the patient's passphrase", p);
    expect(await patient.get("patient/secret")).toBe("p");
    expect((await raw(p.idb as IDBFactory)).keys.keys).not.toContain("main");
  });

  it("backs up and restores a role's entries, under the backup's passphrase", async () => {
    const p = fresh();
    const admin = await createRoleVault("admin", PASS, p);
    await admin.put("admin/secret", new Uint8Array([7, 7]));
    await admin.put("admin/clinics", [{ id: "aa", name: "Aquin" }]);
    const backup = await exportBackup(admin, "the backup's passphrase", p);
    expect(JSON.stringify(backup)).not.toContain("Aquin");

    const elsewhere = fresh();
    const text = JSON.stringify(backup);
    expect(readBackup(text, "clinic")).toBeNull();
    expect(readBackup("not json", "admin")).toBeNull();
    const read = readBackup(text, "admin");
    if (!read) throw new Error("backup not read");
    await expect(restoreBackup(read, PASS, elsewhere)).rejects.toMatchObject({ problem: "wrong" });
    expect(await hasRoleVault("admin", elsewhere)).toBe(false);
    const restored = await restoreBackup(read, "the backup's passphrase", elsewhere);
    expect(await restored.get("admin/secret")).toEqual(new Uint8Array([7, 7]));
    const again = await unlockRoleVault("admin", "the backup's passphrase", elsewhere);
    expect(await again.names()).toEqual(["admin/clinics", "admin/secret"]);
  });

  it("says when the browser has no storage", async () => {
    // This file runs in Node without a global IndexedDB.
    expect(globalThis.indexedDB).toBeUndefined();
    await expect(hasRoleVault("admin")).rejects.toMatchObject({ problem: "unavailable" });
  });

  it("converts hexadecimal both ways", () => {
    expect(toHex(fromHex("00ff10"))).toBe("00ff10");
    expect(() => fromHex("abc")).toThrow();
  });
});
