/**
 * Makes a new wallet for a public network: a random 24-word phrase, written to a file only you can
 * read, outside the repository, and the address to fund from the network's faucet.
 *
 *   npm run wallet:new --workspace backend -- [--network preprod] [--name hrdf] [--out FILE] [--show]
 *
 * --network  preprod (default) or preview: the network the printed address is for. The phrase
 *            itself works on any network.
 * --name     a label for the file name, e.g. "hrdf" or "deployer" (default "wallet")
 * --out      where to write the phrase (default ~/.telesphoros/wallet-<network>-<name>-<date>.txt).
 *            An existing file is never overwritten.
 * --show     also print the phrase, e.g. to copy it into a password manager or into Lace
 *
 * It connects to nothing. Then fund the address, and pass the file to the other scripts:
 *
 *   MIDNIGHT_NETWORK=preprod BLOCKFROST_PROJECT_ID=… WALLET_PHRASE_FILE=<file> npm run wallet -w backend
 *
 * The phrase is the wallet: anyone who reads it can spend its funds. Keep a copy offline or in a
 * password manager; nothing can recover a lost phrase.
 */
import { closeSync, mkdirSync, openSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createKeystore, WalletSeeds } from "@midnightntwrk/wallet-sdk";
import { newPhrase, phraseToSeed } from "./midnight/phrase.js";

const NETWORKS = ["preprod", "preview"];

const { values } = parseArgs({
  options: {
    network: { type: "string", default: "preprod" },
    name: { type: "string", default: "wallet" },
    out: { type: "string" },
    show: { type: "boolean", default: false },
  },
});
const networkId = values.network;
if (!NETWORKS.includes(networkId)) {
  throw new Error(`--network ${networkId} is not one of: ${NETWORKS.join(", ")}`);
}
if (!/^[a-z0-9-]+$/i.test(values.name)) {
  throw new Error("--name may only contain letters, digits and dashes");
}

const phrase = newPhrase();
const seeds = WalletSeeds.fromMasterSeed(Buffer.from(phraseToSeed(phrase), "hex"));
const address = createKeystore({ kind: "schnorr", secret: seeds.unshielded }, networkId)
  .getBech32Address()
  .toString();

const created = new Date().toISOString();
const file = resolve(
  values.out ??
    join(
      homedir(),
      ".telesphoros",
      `wallet-${networkId}-${values.name}-${created.slice(0, 19).replace(/[:T]/g, "-")}.txt`,
    ),
);
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
// "wx": fail rather than replace a file that is already there, which may hold another wallet.
const fd = openSync(file, "wx", 0o600);
try {
  writeSync(
    fd,
    [
      `# Telesphoros wallet "${values.name}", made ${created}.`,
      `# ${networkId} address: ${address}`,
      "# Anyone who reads the line below can spend this wallet's funds.",
      phrase,
      "",
    ].join("\n"),
  );
} finally {
  closeSync(fd);
}

console.log(`Phrase written to:  ${file} (only you can read it)`);
console.log(`Address to fund:    ${address}`);
if (values.show) console.log(`\nPhrase: ${phrase}\n`);
console.log(
  `\nNext:\n` +
    `  1. Keep a copy of the phrase offline or in a password manager.\n` +
    `  2. Fund the address with tNIGHT from the ${networkId} faucet (see doc/PREPROD.md).\n` +
    `  3. Check it: MIDNIGHT_NETWORK=${networkId} BLOCKFROST_PROJECT_ID=… WALLET_PHRASE_FILE=${file} npm run wallet -w backend`,
);
