/*
  For tests: fresh role vaults in a new fake IndexedDB, every role unlocked, with few PBKDF2
  iterations so tests stay fast.
*/
import { IDBFactory } from "fake-indexeddb";
import { forgetHistory } from "./history";
import { createRole, forgetVaults, setVaultPlace } from "./store";
import { ROLES } from "./vault";

export const TEST_PASSPHRASE = "synthetic passphrase";

export async function freshVaults(unlock = true): Promise<IDBFactory> {
  forgetVaults();
  forgetHistory();
  const idb = new IDBFactory();
  setVaultPlace({ idb, iterations: 1_000 });
  if (unlock) for (const role of ROLES) await createRole(role, TEST_PASSPHRASE);
  return idb;
}
