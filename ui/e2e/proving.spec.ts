import { existsSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { installStandin } from "./standin";

/*
  Step 2 of doc/PREPROD_UI.md: the page builds a call from the contract's state and proves it, on
  the device, with the wallet, or with a proving service; the wallet pays and the devnet accepts
  it. Needs the devnet and a contract from `npm run devnet:contract --workspace backend`.
*/

const DEV = "http://localhost:5174";
const SETUP = new URL("./.devnet.json", import.meta.url);

type Devnet = {
  networkId: string;
  contractAddress: string;
  adminSecret: string;
  indexer: string;
  proofServer: string;
};

const devnet = (): Devnet => JSON.parse(readFileSync(SETUP, "utf8"));

/** A study name no other run has used: the contract refuses a study that already exists. */
const studyName = (tag: string) => `${tag}-${Date.now().toString(36)}`.slice(0, 32);

type Outcome = {
  error?: string;
  refused?: string;
  ms?: { build: number; prove: number; pay: number; included: number };
  txId?: string;
  threshold?: string;
};

/** In the page: build createStudy as the administrator, prove with `prover`, pay with the wallet. */
function createStudy(page: Page, d: Devnet, name: string, prover: string, secret = d.adminSecret) {
  return page.evaluate(
    async ({ d, name, prover, secret }): Promise<Outcome> => {
      // Modules of the page, by their address on the dev server.
      const load = (path: string) => import(/* @vite-ignore */ path);
      const call = await load("/src/prod/chain/call.ts");
      const provers = await load("/src/prod/chain/provers.ts");
      const pay = await load("/src/prod/chain/pay.ts");
      const indexer = await load("/src/prod/chain/indexer.ts");
      const wallet = await load("/src/prod/wallet.ts");
      const bytes = (h: string) =>
        new Uint8Array(h.match(/../g)?.map((x) => Number.parseInt(x, 16)) ?? []);
      const study = new TextEncoder().encode(name.padEnd(32, " "));
      const connection = await wallet.connectWallet("standin", d.networkId);
      const t0 = performance.now();
      let tx: unknown;
      try {
        tx = await call.buildCall({
          networkId: d.networkId,
          indexer: connection.config.indexerUri,
          contract: d.contractAddress,
          circuit: "createStudy",
          args: [study, 140n],
          privateState: { secretKey: bytes(secret), visit: null },
        });
      } catch (e) {
        if (e instanceof call.RefusedError) return { refused: (e as { reason: string }).reason };
        return { error: String(e) };
      }
      const t1 = performance.now();
      const handle = await provers.openProver(prover, { connection, service: d.proofServer });
      let proven: string;
      try {
        proven = await call.proveCall(tx, handle);
      } finally {
        handle.stop();
      }
      const t2 = performance.now();
      const txId = await pay.payWithWallet(connection, proven);
      const t3 = performance.now();
      for (let i = 0; i < 120; i++) {
        const ledger = await indexer.readLedger(connection.config.indexerUri, d.contractAddress);
        if (ledger.studies.member(study)) {
          const t4 = performance.now();
          return {
            txId,
            threshold: String(ledger.studies.lookup(study).glucoseThreshold),
            ms: { build: t1 - t0, prove: t2 - t1, pay: t3 - t2, included: t4 - t3 },
          };
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      return { error: "not included after 2 minutes" };
    },
    { d, name, prover, secret },
  );
}

test.describe("proving on the local devnet", () => {
  test.skip(
    process.env.DEVNET !== "1" || !existsSync(SETUP),
    "set DEVNET=1, with the devnet running and npm run devnet:contract --workspace backend",
  );
  test.describe.configure({ timeout: 600_000 });

  let wallet: Awaited<ReturnType<typeof installStandin>> | null = null;
  test.afterEach(async () => {
    await wallet?.stop();
    wallet = null;
  });

  for (const prover of ["device", "wallet", "service"]) {
    test(`proves with the ${prover}, the wallet pays, and the devnet accepts it`, async ({
      page,
    }) => {
      const d = devnet();
      wallet = await installStandin(page, { live: true });
      await page.goto(DEV);
      const outcome = await createStudy(page, d, studyName(prover), prover);
      console.log(`${prover}: ${JSON.stringify(outcome.ms)}`);
      expect(outcome.error).toBeUndefined();
      expect(outcome.threshold).toBe("140");
      expect(outcome.txId).toMatch(/^[0-9a-f]+$/);
      // Proving on the device or the service never asks the wallet to prove.
      expect(wallet.calls.includes("provingProve")).toBe(prover === "wallet");
    });
  }

  test("a call the contract refuses fails before anything is sent", async ({ page }) => {
    const d = devnet();
    wallet = await installStandin(page, { live: true });
    await page.goto(DEV);
    const outcome = await createStudy(page, d, studyName("refused"), "device", "11".repeat(32));
    expect(outcome).toEqual({ refused: "not the administrator" });
    expect(wallet.calls).not.toContain("balanceUnsealedTransaction");
  });
});
