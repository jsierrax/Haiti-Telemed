/*
  Each party's recent actions in this browser (doc/PREPROD_WEB_APP_DESIGN.md, "Recent
  activity"), kept in the vault under "<party>/history", newest first. A payment that failed keeps
  its proven transaction, so it can be paid again without proving again.
*/
import { useSyncExternalStore } from "react";
import type { Stage } from "./action";
import type { CircuitName } from "./chain/call";
import type { Landing } from "./landing";
import type { Payer, Prover } from "./settings";
import { subscribeVaults, unlockedVault, vault } from "./store";

export type Party = "admin" | "clinic" | "patient" | "researcher";

export type HistoryStatus = "landed" | "file" | "refused" | "failed";

export type HistoryEntry = {
  readonly id: string;
  readonly circuit: CircuitName | "payProofFile";
  /** What the person would call it, such as the study's name. */
  readonly subject: string;
  /** When it started, ISO 8601. */
  readonly at: string;
  readonly status: HistoryStatus;
  readonly txId: string | null;
  readonly prover: Prover | null;
  readonly payer: Payer | null;
  readonly ms: Partial<Readonly<Record<Stage, number>>>;
  readonly bytes: number | null;
  /** Why it failed or was refused, in a form the page can translate. */
  readonly failure?: { readonly kind: string; readonly detail: string };
  /** A payment that failed: the proven transaction, and how to tell it landed once paid. */
  readonly retry?: { readonly provenHex: string; readonly landing: Landing };
};

/** At most this many entries are kept: older ones are dropped. */
export const HISTORY_SIZE = 50;

type Store = {
  entries: readonly HistoryEntry[];
  loaded: Promise<void>;
  listeners: Set<() => void>;
};
const stores = new Map<Party, Store>();

function storeOf(party: Party): Store {
  let s = stores.get(party);
  if (!s) {
    const created: Store = { entries: [], loaded: Promise.resolve(), listeners: new Set() };
    created.loaded = vault(party)
      .then((v) => v.get<HistoryEntry[]>(`${party}/history`))
      .then((entries) => {
        created.entries = entries ?? [];
        for (const f of created.listeners) f();
      })
      .catch(() => {});
    stores.set(party, created);
    s = created;
  }
  return s;
}

async function save(party: Party, entries: readonly HistoryEntry[]) {
  const s = storeOf(party);
  s.entries = entries.slice(0, HISTORY_SIZE);
  for (const f of s.listeners) f();
  await (await vault(party)).put(`${party}/history`, s.entries);
}

/** Adds an entry, newest first. */
export async function addHistory(party: Party, entry: HistoryEntry): Promise<void> {
  const s = storeOf(party);
  await s.loaded;
  await save(party, [entry, ...s.entries.filter((e) => e.id !== entry.id)]);
}

/** Changes an entry, such as a failed payment once retried. */
export async function updateHistory(
  party: Party,
  id: string,
  change: (entry: HistoryEntry) => HistoryEntry,
): Promise<void> {
  const s = storeOf(party);
  await s.loaded;
  await save(
    party,
    s.entries.map((e) => (e.id === id ? change(e) : e)),
  );
}

/** For tests: forget what was loaded, so the next read comes from the vault again. */
export const forgetHistory = () => stores.clear();

// A locked vault's history is forgotten too: unlocking it, or another vault for the role, reads
// it again.
subscribeVaults(() => {
  for (const party of [...stores.keys()]) if (!unlockedVault(party)) stores.delete(party);
});

/** The party's recent actions, newest first; changes as they are added. */
export function useHistory(party: Party): readonly HistoryEntry[] {
  const s = storeOf(party);
  return useSyncExternalStore(
    (f) => {
      s.listeners.add(f);
      return () => s.listeners.delete(f);
    },
    () => s.entries,
  );
}

export const newHistoryId = () =>
  `${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
