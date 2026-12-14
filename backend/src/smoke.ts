/**
 * Deploys the smoke contract to the chosen network and calls it once, to prove the whole
 * toolchain works: compiler, proving keys, wallet, DUST, proof server, node and indexer.
 *
 *   npm run compile:zk && npm run smoke --workspace backend
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ContractState } from "@midnight-ntwrk/compact-runtime";
import { deployContract } from "@midnight-ntwrk/midnight-js-contracts";
import { CompiledContract } from "@midnight-ntwrk/midnight-js-protocol/v9/compact-js";
import { Contract, ledger } from "@telesphoros/contract/managed/smoke/contract/index.js";
import { WebSocket } from "ws";
import { network, walletSeed } from "./midnight/network.js";
import { createProviders } from "./midnight/providers.js";
import { createWallet, ensureDust } from "./midnight/wallet.js";

// The wallet SDK syncs over WebSockets and expects the browser global.
Object.assign(globalThis, { WebSocket });

const assets = join(import.meta.dirname, "..", "..", "contract", "src", "managed", "smoke");
if (!existsSync(join(assets, "keys"))) {
  console.error("No proving keys for the smoke contract. Run: npm run compile:zk");
  process.exit(1);
}

const compiled = CompiledContract.make("smoke", Contract).pipe(
  CompiledContract.withVacantWitnesses,
  CompiledContract.withCompiledFileAssets(assets),
);

console.log(`Network: ${network.networkId}`);
const ctx = await createWallet(walletSeed());
try {
  console.log("Syncing wallet…");
  await ctx.wallet.waitForSyncedState();
  console.log("Getting DUST for fees…");
  await ensureDust(ctx);
  const providers = createProviders(ctx, assets, "telesphoros-smoke");
  const deployed = await deployContract(
    providers as never,
    {
      compiledContract: compiled as never,
      args: [],
      privateStateId: "smoke",
      initialPrivateState: {},
    } as never,
  );
  const address = deployed.deployTxData.public.contractAddress;
  console.log(`Deployed at ${address}`);
  const increment = deployed.callTx.increment;
  if (!increment) throw new Error("the smoke contract has no increment circuit");
  await increment();
  const read = await providers.publicDataProvider.queryContractState(address);
  if (!read) throw new Error("contract not found on the indexer");
  const state = read.contractState.deserialize({ v9: ContractState });
  console.log(`count on the ledger: ${ledger(state.data).count}`);
} finally {
  await ctx.close();
}
