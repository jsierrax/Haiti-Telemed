import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import type { StandinWallet } from "../../backend/src/standin/wallet.ts";
import { approveResearcher, openRequests } from "./requests";
import { installStandin } from "./standin";
import { openVault } from "./vault";
import { toView } from "./views";

/*
  Step 5 of doc/PREPROD_UI.md, on the built page against the devnet: the researcher, in French,
  makes requests, refuses files that aren't answers, pays for a patient's proof file, and reads
  the answers and totals from the ledger through their wallet.
*/

const SETUP = new URL("./.devnet.json", import.meta.url);
const DEV = "http://localhost:5174";
const PROOF = { timeout: 600_000 };
const devnet = () =>
  JSON.parse(readFileSync(SETUP, "utf8")) as {
    contractAddress: string;
    adminSecret: string;
    indexer: string;
  };

const VISIT: Record<string, string> = {
  heartRate: "72",
  oxygen: "98",
  respiratoryRate: "15",
  systolic: "135",
  diastolic: "85",
  temperatureC: "36.7",
  bmi: "29.1",
  hematocrit: "41",
  glucose: "151",
  hdl: "44",
  ldl: "130",
  hemoglobin: "13.8",
  creatinine: "1.01",
};

async function partyPage(
  browser: Browser,
  wallet: StandinWallet | null,
  path: string,
  lang: "en" | "fr" = "en",
) {
  const context = await browser.newContext({ deviceScaleFactor: 2, acceptDownloads: true });
  const page = await context.newPage();
  await page.addInitScript((l) => {
    if (localStorage.getItem("lang") === null) localStorage.setItem("lang", l);
  }, lang);
  if (wallet) await installStandin(page, { wallet });
  await page.goto(path);
  await openVault(page);
  return page;
}

async function readQr(page: Page, selector: string): Promise<string | null> {
  const png = PNG.sync.read(await page.locator(selector).screenshot());
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

const file = (name: string, text: string) => {
  const path = join(tmpdir(), `${Date.now().toString(36)}-${name}`);
  writeFileSync(path, text);
  return path;
};

test.describe("the researcher's page on the devnet", () => {
  test.skip(
    process.env.DEVNET !== "1" || !existsSync(SETUP),
    "set DEVNET=1, with the devnet running and npm run devnet:contract --workspace backend",
  );
  test.describe.configure({ timeout: 2_400_000 });

  test("request, refuse what isn't an answer, pay for a proof file, read the answers", async ({
    browser,
  }) => {
    const d = devnet();
    const { StandinWallet } = await import("../../backend/src/standin/wallet.ts");
    const { GENESIS_SEED } = await import("../../backend/src/midnight/network.ts");
    const wallet = await StandinWallet.create({ seed: GENESIS_SEED, live: true });
    try {
      // A patient, a registered clinic, a study, a visit and a consent.
      const clinic = await partyPage(browser, wallet, "/#/clinic");
      await clinic.getByRole("button", { name: "Connect", exact: true }).click();
      await clinic.getByLabel("Which site is this?").selectOption("Aquin Community Hospital");
      await clinic.getByRole("button", { name: "Create the clinic's secret" }).click();
      const clinicId = (await clinic.getByTestId("clinic-id").textContent()) ?? "";

      const patient = await partyPage(browser, null, "/#/patient");
      await patient.getByLabel("The clinic's ID").fill(clinicId);
      const patientRef = (await patient.getByTestId("patient-ref").textContent()) ?? "";

      const admin = await partyPage(browser, wallet, "/#/admin");
      await admin.getByRole("button", { name: "Connect", exact: true }).click();
      await admin.getByLabel("Secret (64 hexadecimal characters)").fill(d.adminSecret);
      await admin.getByRole("button", { name: "Keep it in this browser" }).click();
      await admin.getByRole("radio", { name: /HRDF's proving service/ }).check();
      await admin.getByLabel("Clinic's name").fill("Aquin Community Hospital");
      await admin.getByLabel("Clinic ID").fill(clinicId);
      await admin.getByRole("button", { name: "Register", exact: true }).click();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
      const study = `Research ${Date.now().toString(36)}`;
      await toView(admin, "studies");
      await admin.getByLabel("Study's name").fill(study);
      await admin.getByLabel("Glucose threshold").fill("140");
      await admin.getByRole("button", { name: "Open the study" }).click();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);

      // The page reads the ledger again on its own (every 15 s): wait until it shows the registration.

      await expect(clinic.getByTestId("clinic-registered")).toBeVisible({ timeout: 60_000 });
      await clinic.getByRole("radio", { name: /HRDF's proving service/ }).check();
      await clinic.locator("#f-patientRef").fill(patientRef);
      await clinic.locator("#f-localId").fill("AQ-0200");
      await clinic.locator("#f-age").fill("47");
      await clinic.locator("#f-sex").selectOption("M");
      await clinic.locator("#f-language").selectOption("fr");
      for (const [key, value] of Object.entries(VISIT))
        await clinic.locator(`#f-${key}`).fill(value);
      await clinic.getByRole("button", { name: "Check the visit" }).click();
      await clinic.getByRole("button", { name: "Record the visit" }).click();
      await expect(clinic.getByTestId("action-done")).toBeVisible(PROOF);
      await clinic.getByRole("radio", { name: "Encrypted file" }).check();
      const [visitFile] = await Promise.all([
        clinic.waitForEvent("download"),
        clinic.getByRole("button", { name: "Download the encrypted file" }).click(),
      ]);

      // The patient receives the visit by file and consents, paid by HRDF.
      await toView(patient, "visits");
      await patient.getByLabel("Open a file").setInputFiles(await visitFile.path());
      await expect(patient.getByTestId("received")).toHaveText("Visit added to this device.");
      await toView(patient, "consents");
      await patient.getByRole("radio", { name: /HRDF's proving service/ }).check();
      const consentRegion = patient.getByRole("region", { name: "My consents" });
      const answerRegion = patient.getByRole("region", { name: "Answer a researcher" });
      await consentRegion
        .getByRole("listitem")
        .filter({ hasText: study })
        .getByRole("button", { name: "I agree" })
        .click();
      await expect(consentRegion.getByTestId("action-done")).toBeVisible(PROOF);

      // The researcher, in French: approved by HRDF, then a request opened on the ledger, its
      // code as a QR code and text.
      const researcher = await partyPage(browser, wallet, "/#/researcher", "fr");
      await expect(researcher.getByText(/Connectez votre portefeuille/)).toBeVisible();
      await researcher.getByRole("button", { name: "Connecter", exact: true }).click();
      await expect(researcher.getByTestId("researcher-not-approved")).toHaveCount(0);
      await approveResearcher(researcher, admin, "fr");
      const [code1 = ""] = await openRequests(researcher, "fr", study, 140, 1);
      expect(code1).toMatch(/^tsr1\.[0-9a-f]{64}\.[0-9a-f]{64}$/);
      expect(await readQr(researcher, '[data-testid="request-qr"] svg')).toBe(code1);
      // The request waits for its answer, in the Answers view.
      await toView(researcher, "answers");
      const answers = researcher.getByTestId("researcher-answers");
      await expect(answers.getByRole("listitem")).toHaveCount(1);
      await expect(answers).toContainText("en attente");

      // The patient answers, with the researcher paying: a proof file.
      await toView(patient, "requests");
      await patient.getByLabel("Request code").fill(code1);
      await answerRegion.getByRole("radio", { name: /^The researcher/ }).check();
      const [proofDownload] = await Promise.all([
        patient.waitForEvent("download", PROOF),
        answerRegion.getByRole("button", { name: "Answer", exact: true }).click(),
      ]);
      const proofPath = await proofDownload.path();
      const proof = JSON.parse(readFileSync(proofPath, "utf8"));

      // Files that aren't an answer for this contract are refused, and nothing is paid.
      const balanced = () => wallet.calls.filter((c) => c === "balanceUnsealedTransaction").length;
      const before = balanced();
      await toView(researcher, "files");
      const pay = researcher.getByLabel("Ouvrir un fichier de preuve");
      await pay.setInputFiles(file("hello.json", "hello"));
      await expect(researcher.getByRole("alert")).toHaveText("Ce n'est pas un fichier de preuve.");
      await pay.setInputFiles(
        file("other.json", JSON.stringify({ ...proof, contract: "cd".repeat(32) })),
      );
      await expect(researcher.getByRole("alert")).toHaveText(
        "Cette preuve est pour un autre contrat ou réseau : elle n'a pas été payée.",
      );
      const dev = await browser.newPage();
      await dev.goto(DEV);
      const notAnAnswer = await dev.evaluate(
        async ({ d, name }) => {
          const load = (path: string) => import(/* @vite-ignore */ path);
          const call = await load("/src/prod/chain/call.ts");
          const provers = await load("/src/prod/chain/provers.ts");
          const bytes = (h: string) =>
            new Uint8Array(h.match(/../g)?.map((x) => Number.parseInt(x, 16)) ?? []);
          const tx = await call.buildCall({
            networkId: "undeployed",
            indexer: d.indexer,
            contract: d.contractAddress,
            circuit: "createStudy",
            args: [new TextEncoder().encode(name.padEnd(32, " ")), 150n],
            privateState: { secretKey: bytes(d.adminSecret), visit: null },
          });
          return call.proveCall(tx, provers.serviceProver("http://127.0.0.1:8790"));
        },
        { d, name: `Not an answer ${Date.now().toString(36)}` },
      );
      await dev.close();
      await pay.setInputFiles(file("study.json", JSON.stringify({ ...proof, tx: notAnAnswer })));
      await expect(researcher.getByRole("alert")).toHaveText(
        "Ce n'est pas la réponse d'un patient pour ce contrat (the circuit createStudy) : elle n'a pas été payée.",
      );
      expect(balanced()).toBe(before);

      // The real file: paid by the researcher's wallet, and its answer appears.
      await pay.setInputFiles(proofPath);
      await expect(researcher.getByTestId("file-paid")).toBeVisible(PROOF);
      // The answers are newest first.
      await toView(researcher, "answers");
      await expect(answers.getByRole("listitem").last()).toContainText("oui");
      await expect(researcher.getByTestId("researcher-totals")).toHaveText(
        `${study} : 1 oui, 0 non, 0 en attente, 1 participants distincts.`,
      );

      // A second request, answered and paid by HRDF: the same patient, the same participant.
      const [code2 = ""] = await openRequests(researcher, "fr", study, 140, 1);
      await patient.getByLabel("Request code").fill(code2);
      await answerRegion.getByRole("radio", { name: /^HRDF/ }).check();
      await answerRegion.getByRole("button", { name: "Answer", exact: true }).click();
      await expect(answerRegion.getByTestId("action-done")).toBeVisible(PROOF);
      await toView(researcher, "answers");
      await researcher.getByRole("button", { name: "Relire le registre" }).click();
      await expect(researcher.getByTestId("researcher-totals")).toHaveText(
        `${study} : 2 oui, 0 non, 0 en attente, 1 participants distincts.`,
      );
    } finally {
      await wallet.stop();
    }
  });
});
