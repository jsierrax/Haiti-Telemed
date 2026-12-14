/*
  Who proves (doc/PREPROD_UI.md, "Who proves"): each option is a ProvingProvider, the shape
  midnight-js and the ledger expect, so the rest of the page doesn't depend on the choice.

  - device: the WASM prover in a background worker. The private inputs never leave the device.
  - wallet: the wallet extension's prover, through the DApp Connector.
  - service: HRDF's proof server. It sees the private inputs: a fallback only.
*/
import { httpClientProvingProvider } from "@midnight-ntwrk/midnight-js-http-client-proof-provider";
import type { ProvingProvider } from "@midnight-ntwrk/midnight-js-protocol/v9";
import type { Prover } from "../settings";
import type { Connection } from "../wallet";
import { keyMaterial, lookupKey, zkFiles, zkRegistry } from "./zk";

export type ProverHandle = { readonly proving: ProvingProvider; readonly stop: () => void };

/**
 * Ledger 9's proving provider also hands over a circuit's key material, which a worker or a
 * wallet's prover (check and prove only) doesn't: it comes from the page's own files, found by
 * key location (see `zkRegistry`).
 */
const withKeyMaterial = (proving: Omit<ProvingProvider, "lookupKey">): ProvingProvider => ({
  ...proving,
  lookupKey: lookupKey(zkRegistry()),
});

/** The WASM prover in a worker, which `stop` ends. */
export function deviceProver(): ProverHandle {
  const worker = new Worker(new URL("./prove-worker.ts", import.meta.url), { type: "module" });
  const pending = new Map<number, { ok: (v: never) => void; fail: (e: Error) => void }>();
  // Requests wait until the worker says it is ready: one posted while it loads would be lost.
  let ready = false;
  const waiting: object[] = [];
  let next = 0;
  worker.onmessage = ({
    data,
  }: MessageEvent<{ ready?: true; id: number; result?: never; error?: string }>) => {
    if (data.ready) {
      ready = true;
      for (const m of waiting.splice(0)) worker.postMessage(m);
      return;
    }
    const p = pending.get(data.id);
    pending.delete(data.id);
    if (data.error !== undefined) p?.fail(new Error(data.error));
    else p?.ok(data.result as never);
  };
  // A worker that fails to load or runs out of memory on a small phone sends no reply.
  const failAll = (message: string) => {
    for (const p of pending.values()) p.fail(new Error(message));
    pending.clear();
  };
  worker.onerror = (e) => {
    e.preventDefault();
    failAll(e.message || "the prover stopped");
  };
  worker.onmessageerror = () => failAll("the prover sent an unreadable reply");
  const call = <T>(message: object): Promise<T> =>
    new Promise<T>((ok, fail) => {
      const id = next++;
      pending.set(id, { ok: ok as (v: never) => void, fail });
      if (ready) worker.postMessage({ id, ...message });
      else waiting.push({ id, ...message });
    });
  return {
    proving: withKeyMaterial({
      check: (preimage, location) => call({ op: "check", preimage, location }),
      prove: (preimage, location, binding) => call({ op: "prove", preimage, location, binding }),
    }),
    stop: () => worker.terminate(),
  };
}

/** The wallet's prover. */
export async function walletProver(connection: Connection): Promise<ProverHandle> {
  const proving = await connection.api.getProvingProvider(keyMaterial(zkRegistry()));
  return { proving: withKeyMaterial(proving), stop: () => {} };
}

/** HRDF's proof server, which receives the circuit's files with each request. */
export function serviceProver(url: string): ProverHandle {
  return { proving: httpClientProvingProvider(url, zkFiles()), stop: () => {} };
}

/** The prover chosen, or why it can't be used. */
export async function openProver(
  choice: Prover,
  options: { connection: Connection | null; service: string | null },
): Promise<ProverHandle> {
  if (choice === "device") return deviceProver();
  if (choice === "wallet") {
    if (!options.connection) throw new Error("connect a wallet to prove with it");
    return walletProver(options.connection);
  }
  if (!options.service) throw new Error("no proving service in this build");
  return serviceProver(options.service);
}
