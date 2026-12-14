/*
  The circuits' files, served under ZK_BASE (zk-base.ts; scripts/zk-assets.mjs): each circuit's
  prover key, verifier key and compiled circuit, and the public parameters. The device and the
  wallet prove from them; HRDF's proving service receives them with each request.
*/
import { FetchZkConfigProvider } from "@midnight-ntwrk/midnight-js-fetch-zk-config-provider";
import {
  type KeyMaterialProvider,
  ZKConfigRegistry,
  zkConfigToProvingKeyMaterial,
} from "@midnight-ntwrk/midnight-js-types";

import { ZK_BASE, zkBaseUrl } from "./zk-base";

export { ZK_BASE, zkBaseUrl };

/**
 * The circuits' files, fetched from ZK_BASE. The provider keeps `fetch` as a property and
 * calls it as a method, which browsers refuse ("Illegal invocation"), so it gets a function that
 * calls the global one.
 */
export const zkFiles = (): FetchZkConfigProvider<string> =>
  new FetchZkConfigProvider<string>(zkBaseUrl(), {
    fetchFunc: (input, init) => fetch(input, init),
  });

/**
 * The circuits' files, found by key location. On ledger 9 a prover asks for a circuit's files by
 * its key location, `contract:<address>/<circuit>?vk=<hash of the deployed verifier key>`, not by
 * its name. The registry finds the circuit whose verifier key has that hash, so files that don't
 * match the deployed contract are refused rather than proved with. Any other location (the
 * protocol's own circuits, `midnight/...`) has no files here.
 */
export const zkRegistry = (zk: FetchZkConfigProvider<string> = zkFiles()) =>
  new ZKConfigRegistry([zk]);

/** A circuit's key material for a ledger 9 prover's `lookupKey`, by key location. */
export const lookupKey = (registry: ZKConfigRegistry) => async (location: string) => {
  const config = await registry.resolveKeyLocation(location);
  return config === undefined ? undefined : zkConfigToProvingKeyMaterial(config);
};

/**
 * The files for a wallet's prover, by key location, as a plain object with its own functions: a
 * wallet that copies the object into its extension sees only own properties, and the registry's
 * methods are on its class.
 */
export const keyMaterial = (registry: ZKConfigRegistry): KeyMaterialProvider => {
  const km = registry.asKeyMaterialProvider();
  return {
    getZKIR: (location: string) => km.getZKIR(location),
    getProverKey: (location: string) => km.getProverKey(location),
    getVerifierKey: (location: string) => km.getVerifierKey(location),
  };
};

/**
 * Checks that the circuit's files are where ZK_BASE says. A server that lacks them may answer with
 * its HTML page instead of a 404, which provers then fail on far from the cause.
 */
export async function requireZkFiles(circuit: string): Promise<void> {
  const res = await fetch(`${ZK_BASE}/zkir/${circuit}.bzkir`, { method: "HEAD" });
  if (!res.ok || (res.headers.get("content-type") ?? "").includes("text/html")) {
    throw new Error(`the circuit's files are missing from ${ZK_BASE}/`);
  }
}
