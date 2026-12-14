import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { installStandin } from "./standin";

/*
  Step 3 of doc/PREPROD_WEB_APP_DESIGN.md (#34), on the devnet: what an action reports is checked
  against the ledger, and a failed payment is paid again from its kept proof, without proving again.
*/

const SETUP = new URL("./.devnet.json", import.meta.url);
const DEV = "http://localhost:5174";
const devnet = () =>
  JSON.parse(readFileSync(SETUP, "utf8")) as {
    contractAddress: string;
    adminSecret: string;
    indexer: string;
  };

test.describe("what the logic reports, on the devnet", () => {
  test.skip(process.env.DEVNET !== "1" || !existsSync(SETUP), "set DEVNET=1");
  test.describe.configure({ timeout: 900_000 });

  test("public values match the ledger, and a failed payment is retried from its proof", async ({
    page,
  }) => {
    const d = devnet();
    const wallet = await installStandin(page, { live: true });
    const { pureCircuits } = await import(
      "@telesphoros/contract/managed/telesphoros/contract/index.js"
    );
    const name = `Retry ${Date.now().toString(36)}`;
    const studyBytes = Buffer.from(name.padEnd(32, " "));
    const patientSecret = crypto.getRandomValues(new Uint8Array(32));
    const tag = Buffer.from(pureCircuits.consentTag(patientSecret, studyBytes)).toString("hex");
    // The first payment fails, as if the wallet couldn't balance it.
    wallet.failNextPayment = true;
    try {
      await page.goto(DEV);
      const out = await page
        .evaluate(
          async ({ d, name, patientSecret, tag }) => {
            const load = (path: string) => import(/* @vite-ignore */ path);
            const action = await load("/src/prod/action.ts");
            const settings = await load("/src/prod/settings.ts");
            const walletMod = await load("/src/prod/wallet.ts");
            const vault = await load("/src/prod/vault.ts");
            const s = settings.readSettings({
              VITE_CONTRACT_ADDRESS: d.contractAddress,
              VITE_NETWORK_ID: "undeployed",
              VITE_PROVERS: "service",
              VITE_PAYERS: "hrdf,own",
              VITE_HRDF_SERVICE: "http://127.0.0.1:8790",
            }).settings;
            const connection = await walletMod.connectWallet("standin", "undeployed");
            const ctx = {
              settings: s,
              connection,
              prover: "service",
              readUrl: d.indexer,
              payer: "own",
            };
            const study = new TextEncoder().encode(name.padEnd(32, " "));
            const admin = { secretKey: vault.fromHex(d.adminSecret), visit: null };

            // 1. The study's creation fails at the payment: the proof is kept.
            let kept: { provenHex: string } | null = null;
            let failure: unknown = null;
            try {
              await action.runAction(
                {
                  circuit: "createStudy",
                  args: [study, 150n],
                  privateState: admin,
                  landing: { kind: "study", id: vault.toHex(study) },
                },
                ctx,
                () => {},
              );
            } catch (e) {
              failure = action.failureOf(e);
              if (e instanceof action.PaymentFailed)
                kept = { provenHex: (e as { provenHex: string }).provenHex };
            }
            if (!kept) return { error: "the payment didn't fail as set up" };
            // 2. Paid again from the kept proof: the study lands.
            const retried = await action.retryPayment(
              { provenHex: kept.provenHex, landing: { kind: "study", id: vault.toHex(study) } },
              "own",
              ctx,
            );
            // 3. A patient consents, HRDF pays: what the report says is public is on the ledger.
            const patient = { secretKey: vault.fromHex(patientSecret), visit: null };
            const consent = await action.runAction(
              {
                circuit: "grantConsent",
                args: [study],
                privateState: patient,
                landing: { kind: "consent", tag, present: true },
              },
              { ...ctx, payer: "hrdf" },
              () => {},
            );
            return {
              failure,
              retriedStudy: retried.ledger.studies.member(study),
              retriedTx: retried.txId,
              report: {
                prover: consent.prover,
                payer: consent.payer,
                bytes: consent.bytes,
                hexBytes: consent.provenHex.length / 2,
                txId: consent.txId,
              },
              published: consent.disclosure.public.map((i: { label: string; value: string }) => [
                i.label,
                i.value,
              ]),
              kept: consent.disclosure.private.map((i: { label: string; value: string }) => [
                i.label,
                i.value,
              ]),
              onLedger: consent.ledger.consents.member(vault.fromHex(tag)),
            };
          },
          { d, name, patientSecret: Buffer.from(patientSecret).toString("hex"), tag },
        )
        .catch((e: Error) => ({ error: e.message }));
      expect(out).not.toHaveProperty("error");
      const o = out as {
        failure: { kind: string; error?: { problem: string } };
        retriedStudy: boolean;
        retriedTx: string;
        report: { prover: string; payer: string; bytes: number; hexBytes: number; txId: string };
        published: [string, string][];
        kept: [string, string][];
        onLedger: boolean;
      };
      expect(o.failure.kind).toBe("wallet");
      expect(o.retriedStudy).toBe(true);
      expect(o.retriedTx).toMatch(/^[0-9a-f]+$/);
      expect(o.report).toMatchObject({ prover: "service", payer: "hrdf" });
      expect(o.report.bytes).toBe(o.report.hexBytes);
      expect(o.report.bytes).toBeGreaterThan(1000);
      expect(o.published).toContainEqual(["disclosure.pseudonymAdded", tag]);
      expect(o.onLedger).toBe(true);
      expect(o.kept).toEqual([["disclosure.patientSecret", "disclosure.neverSent"]]);
      expect(wallet.calls.filter((c) => c === "provingProve")).toHaveLength(0);
    } finally {
      await wallet.stop();
    }
  });
});
