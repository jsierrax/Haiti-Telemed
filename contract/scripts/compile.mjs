// Compiles every contract in src/ into src/managed/<name>. Pass --skip-zk to skip proving keys
// (fast, enough for unit tests); the devnet and Preprod need the keys.
//
// The compiler replaces its whole output folder, so a run without keys would delete keys made
// earlier. To avoid that, each run records a hash of the source and the compiler version in
// src/managed/<name>/.source-hash, and a run is skipped when its output is already up to date:
// `npm run compile` keeps the keys from `npm run compile:zk` as long as the contract is unchanged.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// Every run uses the same compiler. 0.36.1 is the Compact toolchain for ledger 9 (language 0.28),
// whose output runs on compact-runtime 0.21.0 and Midnight.js 5.0.1; see doc/TOOLCHAIN.md.
const COMPILER = "0.36.1";

const src = join(import.meta.dirname, "..", "src");
const flags = process.argv.slice(2);
const withKeys = !flags.includes("--skip-zk");

for (const file of readdirSync(src).filter((f) => f.endsWith(".compact"))) {
  const name = basename(file, ".compact");
  const out = join(src, "managed", name);
  const stampFile = join(out, ".source-hash");
  const hash = createHash("sha256")
    .update(COMPILER)
    .update(readFileSync(join(src, file)))
    .digest("hex");
  const [stampHash, stampKeys] = existsSync(stampFile)
    ? readFileSync(stampFile, "utf8").trim().split(" ")
    : [];
  const upToDate = stampHash === hash && (!withKeys || stampKeys === "keys");
  if (upToDate) {
    console.log(`${file} is up to date${stampKeys === "keys" ? " (with proving keys)" : ""}`);
    continue;
  }
  if (!withKeys && stampKeys === "keys") {
    console.log(
      `${file} changed: its proving keys are now stale. Run npm run compile:zk for the devnet.`,
    );
  }
  console.log(`compiling ${file}`);
  execFileSync("compact", ["compile", `+${COMPILER}`, ...flags, join(src, file), out], {
    stdio: "inherit",
  });
  writeFileSync(stampFile, `${hash} ${withKeys ? "keys" : "nokeys"}\n`);
}
