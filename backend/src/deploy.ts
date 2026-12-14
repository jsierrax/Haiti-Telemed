/**
 * Deploys the contract for the production page (doc/PREPROD_DEPLOY.md), on the network chosen
 * with MIDNIGHT_NETWORK, paid by the wallet in WALLET_PHRASE_FILE, WALLET_PHRASE or WALLET_SEED
 * (on the local devnet, the genesis wallet).
 *
 *   MIDNIGHT_NETWORK=preprod BLOCKFROST_PROJECT_ID=… WALLET_PHRASE_FILE=~/.telesphoros/wallet-….txt \
 *     npm run deploy -w backend
 *
 * A new wallet for this comes from `npm run wallet:new -w backend`.
 *
 * It makes a new administrator's secret, deploys the contract with its hash, and then:
 *  - writes the secret to a file only you can read, outside the repository (ADMIN_SECRET_FILE,
 *    default ~/.telesphoros/admin-<network>-<address>.txt). The administrator imports it once into
 *    their page; keep a copy offline, since without it no clinic or study can ever be added;
 *  - writes the page's build settings for this contract to ui/.env.production.local (not
 *    committed), for `npm run build:prod -w ui`.
 *
 * For the browser tests (`npm run devnet:contract`, LOCAL DEVNET ONLY), TEST_SETUP_FILE names a
 * file to write the address and the administrator's secret to, in plain text, instead of the
 * page's settings: the tests build the page with their own.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pureCircuits } from "@telesphoros/contract";
import { WebSocket } from "ws";
import { ASSETS } from "./demo/connect.js";
import { MidnightExecutor } from "./demo/midnight-executor.js";
import { network, walletSeed } from "./midnight/network.js";
import { createWallet, ensureDust, logSyncProgress } from "./midnight/wallet.js";

// The wallet SDK syncs over WebSockets and expects the browser global.
Object.assign(globalThis, { WebSocket });

if (!existsSync(join(ASSETS, "keys"))) {
  throw new Error("No proving keys for the contract. Run: npm run compile:zk");
}

const started = Date.now();
const adminSecret = new Uint8Array(randomBytes(32));
console.log(`Deploying on ${network.networkId}. Syncing the wallet that pays…`);
const ctx = await createWallet(walletSeed());
const progress = logSyncProgress(ctx);
try {
  const synced = await ctx.wallet.waitForSyncedState();
  const night = Object.values(synced.unshielded.balances).reduce((a, b) => a + b, 0n);
  if (network.isPublic && night === 0n && synced.dust.balance(new Date()) === 0n) {
    // Nothing to pay with: say so now rather than wait half an hour for DUST that can't come.
    console.error(
      `\nThe wallet has no NIGHT and no DUST. Fund this address from the ${network.networkId} faucet ` +
        `(doc/PREPROD.md), then run this again:\n  ${ctx.unshieldedKeystore.getBech32Address().toString()}`,
    );
    process.exit(2);
  }
  await ensureDust(ctx);
  progress.unsubscribe();
  const executor = new MidnightExecutor(network.networkId, ctx, ASSETS, `deploy-${Date.now()}`);
  const address = await executor.deploy(
    { secretKey: adminSecret, visit: null },
    pureCircuits.adminId(adminSecret),
  );

  const secretFile =
    process.env.ADMIN_SECRET_FILE ??
    join(homedir(), ".telesphoros", `admin-${network.networkId}-${address}.txt`);
  mkdirSync(dirname(secretFile), { recursive: true, mode: 0o700 });
  writeFileSync(secretFile, `${Buffer.from(adminSecret).toString("hex")}\n`, { mode: 0o600 });
  chmodSync(secretFile, 0o600);

  const testFile = process.env.TEST_SETUP_FILE;
  if (testFile) {
    if (network.isPublic) throw new Error("TEST_SETUP_FILE is for the local devnet only");
    writeFileSync(
      testFile,
      `${JSON.stringify(
        {
          networkId: network.networkId,
          contractAddress: address,
          adminSecret: Buffer.from(adminSecret).toString("hex"),
          indexer: network.indexer,
          proofServer: network.proofServer,
        },
        null,
        2,
      )}\n`,
    );
    console.log(
      `Deployed ${address} in ${Math.round((Date.now() - started) / 1000)} s: ${testFile}`,
    );
    process.exit(0);
  }

  const envFile = join(import.meta.dirname, "..", "..", "ui", ".env.production.local");
  const kept = existsSync(envFile)
    ? readFileSync(envFile, "utf8")
        .split("\n")
        .filter((l) => l.trim() !== "" && !/^VITE_(CONTRACT_ADDRESS|NETWORK_ID)=/.test(l))
    : [];
  writeFileSync(
    envFile,
    [`VITE_CONTRACT_ADDRESS=${address}`, `VITE_NETWORK_ID=${network.networkId}`, ...kept, ""].join(
      "\n",
    ),
  );

  console.log(`\nDeployed in ${Math.round((Date.now() - started) / 1000)} s.`);
  console.log(`Contract:              ${address}`);
  console.log(`Administrator secret:  ${secretFile} (only you can read it; keep a copy offline)`);
  console.log(`Page settings:         ${envFile}`);
  console.log(
    "\nNext: set VITE_PROVERS, VITE_PAYERS and VITE_HRDF_SERVICE there (see ui/.env.example), start HRDF's service with CONTRACT_ADDRESS, and build the page.",
  );
} finally {
  await ctx.close();
}
process.exit(0);
