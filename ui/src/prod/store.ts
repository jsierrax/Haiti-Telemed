/*
  React hooks over the role vaults and the ledger, shared by the party pages.
*/

import type { Ledger } from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { type IndexerSource, readLedger } from "./chain/indexer";
import {
  type Backup,
  createRoleVault,
  deleteRoleVault,
  hasRoleVault,
  type Role,
  restoreBackup,
  unlockRoleVault,
  type Vault,
  type VaultPlace,
} from "./vault";

/*
  The role vaults unlocked in this tab. A vault stays unlocked until the person locks it or the
  tab closes: its key lives only in this page's memory.
*/
const unlocked = new Map<Role, Vault>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version++;
  for (const f of listeners) f();
};

/** For tests: where the vaults live, instead of the browser's IndexedDB and WebCrypto. */
let where: VaultPlace | undefined;
export const setVaultPlace = (p: VaultPlace | undefined) => {
  where = p;
};

export function subscribeVaults(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}
const vaultsVersion = () => version;

/** The role's unlocked vault, or null. */
export const unlockedVault = (role: Role): Vault | null => unlocked.get(role) ?? null;

/**
 * The role this tab is connected as: the role whose vault is unlocked. The connect screen opens
 * one role at a time (connectRole), so there is at most one.
 */
export const connectedRole = (): Role | null => unlocked.keys().next().value ?? null;

/** The connected role, as it changes. */
export function useConnectedRole(): Role | null {
  useSyncExternalStore(subscribeVaults, vaultsVersion);
  return connectedRole();
}

/** The role's vault, waiting until it is unlocked. */
export function vault(role: Role): Promise<Vault> {
  const open = unlocked.get(role);
  if (open) return Promise.resolve(open);
  return new Promise((resolve) => {
    const stop = subscribeVaults(() => {
      const v = unlocked.get(role);
      if (v) {
        stop();
        resolve(v);
      }
    });
  });
}

/**
 * Connects this tab as `role`: every other role's vault is locked first, then the role's vault is
 * unlocked, created or restored by `open`.
 */
export async function connectRole(role: Role, open: () => Promise<void>): Promise<void> {
  for (const other of [...unlocked.keys()]) if (other !== role) unlocked.delete(other);
  changed();
  await open();
}

export async function unlockRole(role: Role, passphrase: string): Promise<void> {
  unlocked.set(role, await unlockRoleVault(role, passphrase, where));
  changed();
}

export async function createRole(role: Role, passphrase: string): Promise<void> {
  unlocked.set(role, await createRoleVault(role, passphrase, where));
  changed();
}

export async function restoreRole(
  backup: Backup,
  passphrase: string,
  verify?: (entries: Record<string, unknown>) => boolean,
): Promise<void> {
  unlocked.set(backup.role, await restoreBackup(backup, passphrase, where, verify));
  changed();
}

/** Locks `role`'s vault, or every vault: its key is forgotten. */
export function lockRole(role?: Role): void {
  if (role) unlocked.delete(role);
  else unlocked.clear();
  changed();
}

/** Deletes `role`'s vault for good, unlocked or not: what it held can't be recovered. */
export async function destroyRole(role: Role): Promise<void> {
  await deleteRoleVault(role, where);
  unlocked.delete(role);
  changed();
}

export const roleHasVault = (role: Role) => hasRoleVault(role, where);

export type RoleState = "loading" | "none" | "locked" | "open" | "unavailable";

/** Whether `role` has a vault here, and whether it is unlocked. */
export function useRoleState(role: Role): RoleState {
  const v = useSyncExternalStore(subscribeVaults, vaultsVersion);
  const [exists, setExists] = useState<boolean | null | "unavailable">(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `v` reads it again after a change.
  useEffect(() => {
    let live = true;
    roleHasVault(role).then(
      (e) => live && setExists(e),
      () => live && setExists("unavailable"),
    );
    return () => {
      live = false;
    };
  }, [role, v]);
  if (unlocked.has(role)) return "open";
  if (exists === "unavailable") return "unavailable";
  if (exists === null) return "loading";
  return exists ? "locked" : "none";
}

/** For tests: lock every vault and forget where they live. */
export const forgetVaults = () => {
  unlocked.clear();
  where = undefined;
  changed();
};

/**
 * One entry of its role's vault ("clinic/visits" is the clinic's): undefined while it loads or
 * while the vault is locked, null when there is none. Setting it stores it encrypted; setting
 * null deletes it.
 */
export function useVaultEntry<T>(name: string) {
  const role = name.split("/")[0] as Role;
  const v = useSyncExternalStore(subscribeVaults, vaultsVersion);
  const [value, setValue] = useState<T | null | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `v` reads it again once unlocked.
  useEffect(() => {
    const open = unlocked.get(role);
    if (!open) {
      setValue(undefined);
      return;
    }
    let live = true;
    open
      .get<T>(name)
      .then((x) => live && setValue(x ?? null))
      .catch((err) => live && setError(err));
    return () => {
      live = false;
    };
  }, [name, role, v]);

  const set = useCallback(
    async (next: T | null) => {
      const open = await vault(role);
      if (next === null) await open.delete(name);
      else await open.put(name, next);
      setValue(next);
    },
    [name, role],
  );
  return [value, set, error] as const;
}

/**
 * The contract's public ledger, read from `url`, with a way to read it again. It is read again
 * every `everyMs` and when the tab regains focus, so a page left open sees what other parties do
 * (a study opened, a visit recorded, an answer given) without being reloaded.
 */
export function useLedger(url: IndexerSource | null, contract: string, everyMs = 15_000) {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const refresh = useCallback(() => setCount((c) => c + 1), []);
  const key = typeof url === "string" ? url : url ? url.join("\0") : "";

  // biome-ignore lint/correctness/useExhaustiveDependencies: `count` is how refresh() reads it again.
  useEffect(() => {
    if (!key) return;
    let live = true;
    const urls = key.split("\0");
    readLedger(urls.length === 1 ? (urls[0] ?? key) : urls, contract).then(
      (l) => {
        if (!live) return;
        setLedger(l);
        setError(null);
      },
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [key, contract, count]);

  useEffect(() => {
    if (!key) return;
    const timer = setInterval(refresh, everyMs);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [key, everyMs, refresh]);

  return { ledger, error, refresh, setLedger };
}
