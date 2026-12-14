/*
  Proves on the device, off the page's main thread: a proof takes tens of seconds and would freeze
  the page. The private inputs are in the preimage, which never leaves this browser.

  A message posted while a module worker is still loading its imports is lost if onmessage isn't
  set yet. So the worker imports nothing heavy up front (the prover is loaded inside the handler),
  and says when it is ready: the page holds its requests until then.
*/
import { ZK_BASE } from "./zk-base";

const get = async (path: string): Promise<Uint8Array> => {
  const res = await fetch(`${ZK_BASE}/${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

let prover: Promise<import("@midnight-ntwrk/zkir-v3").ProvingProvider> | null = null;
const load = () => {
  // The circuit's files are found by key location, as on the page (zk.ts, `zkRegistry`).
  prover ??= Promise.all([import("@midnight-ntwrk/zkir-v3"), import("./zk")]).then(([zkir, zk]) =>
    zkir.provingProvider({
      lookupKey: zk.lookupKey(zk.zkRegistry()),
      getParams: (k) => get(`bls_midnight_2p${k}`),
    }),
  );
  return prover;
};

type Request = {
  id: number;
  op: "check" | "prove";
  preimage: Uint8Array;
  location: string;
  binding?: bigint;
};

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const p = await load();
    const result =
      data.op === "prove"
        ? await p.prove(data.preimage, data.location, data.binding)
        : await p.check(data.preimage, data.location);
    self.postMessage({ id: data.id, result });
  } catch (e) {
    self.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};

self.postMessage({ ready: true });
