import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

/*
  Captures real proven transactions for the fee service's unit tests
  (backend/src/hrdf/fixtures/): a patient's grantConsent, which the service must pay for, and an
  administrator's createStudy, which it must refuse. Neither is submitted. Run once, with
  CAPTURE=1 and DEVNET=1, after a run that opened a study: the files are public data for a devnet
  test contract, with no secret in them.
*/

const SETUP = new URL("./.devnet.json", import.meta.url);
const OUT = new URL("../../backend/src/hrdf/fixtures/", import.meta.url);

test.skip(process.env.CAPTURE !== "1" || !existsSync(SETUP), "set CAPTURE=1 and DEVNET=1");
test.setTimeout(600_000);

test("capture a patient's and an administrator's proven transactions", async ({ page }) => {
  const d = JSON.parse(readFileSync(SETUP, "utf8")) as {
    contractAddress: string;
    adminSecret: string;
    indexer: string;
  };
  await page.goto("http://localhost:5174");
  const txs = await page.evaluate(
    async ({ d, patientSecret, newStudy }) => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const call = await load("/src/prod/chain/call.ts");
      const provers = await load("/src/prod/chain/provers.ts");
      const indexer = await load("/src/prod/chain/indexer.ts");
      const bytes = (h: string) =>
        new Uint8Array(h.match(/../g)?.map((x) => Number.parseInt(x, 16)) ?? []);
      const prover = provers.serviceProver("http://127.0.0.1:8790");
      const prove = async (circuit: string, args: unknown[], secretKey: Uint8Array) =>
        call.proveCall(
          await call.buildCall({
            networkId: "undeployed",
            indexer: d.indexer,
            contract: d.contractAddress,
            circuit,
            args,
            privateState: { secretKey, visit: null },
          }),
          prover,
        );
      // A study already on the ledger, from an earlier run: a patient can consent to it.
      const ledger = await indexer.readLedger(d.indexer, d.contractAddress);
      const existing = [...ledger.studies][0];
      if (!existing) throw new Error("no study on the ledger: run the page tests first");
      return {
        grantConsent: await prove("grantConsent", [existing[0]], bytes(patientSecret)),
        createStudy: await prove(
          "createStudy",
          [new TextEncoder().encode(newStudy.padEnd(32, " ")), 140n],
          bytes(d.adminSecret),
        ),
      };
    },
    {
      d,
      patientSecret: randomBytes(32).toString("hex"),
      newStudy: `Fixture ${Date.now().toString(36)}`,
    },
  );
  expect(txs.grantConsent).toMatch(/^[0-9a-f]+$/);
  expect(txs.createStudy).toMatch(/^[0-9a-f]+$/);
  mkdirSync(OUT, { recursive: true });
  for (const [name, hex] of Object.entries(txs))
    writeFileSync(new URL(`${name}.hex`, OUT), `${hex}\n`);
  writeFileSync(new URL("contract.txt", OUT), `${d.contractAddress}\n`);
});
