// Copies what proving needs into prod/public/zk/, served with the production page: each circuit's
// prover key, verifier key and compiled circuit from the contract (npm run compile:zk), the
// compiler's manifest of them (Midnight.js 5 checks every file it loads against it, and reads the
// contract's runtime version from it), and the public parameters for the circuits' sizes, downloaded once from Midnight's parameter server and
// kept in ~/.cache/midnight/zk-params. Run by npm run build:prod and dev:prod.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Zkir } from "@midnight-ntwrk/zkir-v3";

const managed = join(import.meta.dirname, "../../contract/src/managed/telesphoros");
const out = join(import.meta.dirname, "../prod/public/zk");
const cache = join(homedir(), ".cache/midnight/zk-params");

if (!existsSync(join(managed, "keys"))) {
  throw new Error(`${managed}/keys missing: run npm run compile:zk first`);
}
const circuits = readdirSync(join(managed, "keys"))
  .filter((f) => f.endsWith(".prover"))
  .map((f) => f.slice(0, -".prover".length))
  .sort();

// The manifest and the contract info beside it: without them Midnight.js refuses the files.
mkdirSync(join(out, "compiler"), { recursive: true });
for (const file of ["contract-manifest.json", "contract-info.json"]) {
  copyFileSync(join(managed, "compiler", file), join(out, "compiler", file));
}

const sizes = new Set();
for (const circuit of circuits) {
  for (const [dir, ext] of [
    ["keys", "prover"],
    ["keys", "verifier"],
    ["zkir", "bzkir"],
  ]) {
    mkdirSync(join(out, dir), { recursive: true });
    copyFileSync(join(managed, dir, `${circuit}.${ext}`), join(out, dir, `${circuit}.${ext}`));
  }
  sizes.add(Zkir.deserialize(readFileSync(join(managed, "zkir", `${circuit}.bzkir`))).getK());
}

for (const k of [...sizes].sort((a, b) => a - b)) {
  const name = `bls_midnight_2p${k}`;
  let params = existsSync(join(cache, name)) ? readFileSync(join(cache, name)) : null;
  if (params === null) {
    const res = await fetch(`https://srs.midnight.network/${name}`);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    params = Buffer.from(await res.arrayBuffer());
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, name), params);
  }
  writeFileSync(join(out, name), params);
}
console.log(
  `prod/public/zk: ${circuits.join(", ")}; parameters for k = ${[...sizes].sort((a, b) => a - b).join(", ")}`,
);
