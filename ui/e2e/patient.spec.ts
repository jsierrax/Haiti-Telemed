import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import qrcode from "qrcode-generator";
import type { StandinWallet } from "../../backend/src/standin/wallet.ts";
import { approveResearcher, openRequests } from "./requests";
import { installStandin } from "./standin";
import { openVault } from "./vault";
import { toView } from "./views";

/*
  Step 4 of doc/PREPROD_UI.md, on the built page against the devnet: a patient without a wallet
  receives a visit by scanning its QR code with the camera, consents, and answers requests, paid
  by HRDF, by the researcher (a proof file) and by their own wallet. The patient's page is in
  French; the administrator's and the clinic's in English.
*/

const SETUP = new URL("./.devnet.json", import.meta.url);
const HRDF = "http://127.0.0.1:8790";
const DEV = "http://localhost:5174";
const BASE = "http://localhost:4174";
const PROOF = { timeout: 600_000 };
const devnet = () =>
  JSON.parse(readFileSync(SETUP, "utf8")) as {
    contractAddress: string;
    adminSecret: string;
    indexer: string;
  };

const VISIT: Record<string, string> = {
  heartRate: "78",
  oxygen: "97",
  respiratoryRate: "16",
  systolic: "128",
  diastolic: "82",
  temperatureC: "36.8",
  bmi: "27.4",
  hematocrit: "39.5",
  glucose: "142",
  hdl: "48",
  ldl: "121",
  hemoglobin: "13.1",
  creatinine: "0.92",
};

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const studyHex = (name: string) => hex(Buffer.from(name.padEnd(32, " ")));

/**
 * A video file showing `text` as a QR code, for Chromium's fake camera: one frame of YUV 4:2:0,
 * black cells on white, which Chromium plays in a loop.
 */
function qrVideo(text: string, file: string) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const size = 960;
  const scale = Math.floor((size - 80) / n);
  const offset = Math.floor((size - n * scale) / 2);
  const y = Buffer.alloc(size * size, 255);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if (!qr.isDark(row, col)) continue;
      for (let dy = 0; dy < scale; dy++) {
        y.fill(
          0,
          (offset + row * scale + dy) * size + offset + col * scale,
          (offset + row * scale + dy) * size + offset + (col + 1) * scale,
        );
      }
    }
  }
  const chroma = Buffer.alloc((size / 2) * (size / 2), 128);
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from(`YUV4MPEG2 W${size} H${size} F10:1 Ip A1:1 C420jpeg\nFRAME\n`),
      y,
      chroma,
      chroma,
    ]),
  );
}

/** The contract's ledger, read in Node as anyone can. */
async function ledgerNow(indexer: string, contract: string) {
  const { readLedger } = await import("../src/prod/chain/indexer.ts");
  return readLedger(indexer, contract);
}

async function partyPage(browser: Browser, wallet: StandinWallet, path: string) {
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("lang", "en"));
  await installStandin(page, { wallet });
  await page.goto(path);
  await openVault(page);
  return page;
}

async function readQr(page: Page, selector: string): Promise<string | null> {
  const png = PNG.sync.read(await page.locator(selector).screenshot());
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

test.describe("the patient's page on the devnet", () => {
  test.skip(
    process.env.DEVNET !== "1" || !existsSync(SETUP),
    "set DEVNET=1, with the devnet running and npm run devnet:contract --workspace backend",
  );
  test.describe.configure({ timeout: 2_400_000 });

  test("receive a visit by camera, consent, and answer with each payer", async ({
    browser,
    playwright,
  }) => {
    const d = devnet();
    const { StandinWallet } = await import("../../backend/src/standin/wallet.ts");
    const { GENESIS_SEED } = await import("../../backend/src/midnight/network.ts");
    const { pureCircuits } = await import(
      "@telesphoros/contract/managed/telesphoros/contract/index.js"
    );
    const wallet = await StandinWallet.create({ seed: GENESIS_SEED, live: true });
    const profile = mkdtempSync(join(tmpdir(), "telesphoros-patient-"));
    const video = join(profile, "..", `${profile.split("/").pop()}-qr.y4m`);
    let patient: BrowserContext | null = null;

    // The patient's browser, on a phone (the end-to-end test goes through on a computer), kept on
    // disk so it keeps its vault when restarted with a camera.
    const openPatient = async (camera: string | null) => {
      const context = await playwright.chromium.launchPersistentContext(profile, {
        baseURL: BASE,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        acceptDownloads: true,
        permissions: camera ? ["camera"] : [],
        args: camera
          ? [
              "--use-fake-ui-for-media-stream",
              "--use-fake-device-for-media-stream",
              `--use-file-for-fake-video-capture=${camera}`,
            ]
          : [],
      });
      const page = context.pages()[0] ?? (await context.newPage());
      await page.addInitScript(() => {
        if (localStorage.getItem("lang") === null) localStorage.setItem("lang", "fr");
      });
      await installStandin(page, { wallet });
      await page.goto("/#/patient");
      await openVault(page);
      return { context, page };
    };

    try {
      // 1. The clinic makes its secret; the patient opens the page: no wallet, a new secret, and
      // their card for that clinic, from the ID the clinic shows.
      const clinic = await partyPage(browser, wallet, "/#/clinic");
      await clinic.getByRole("button", { name: "Connect", exact: true }).click();
      await clinic.getByLabel("Which site is this?").selectOption("Satellite clinic 4");
      await clinic.getByRole("button", { name: "Create the clinic's secret" }).click();
      const clinicId = (await clinic.getByTestId("clinic-id").textContent()) ?? "";

      let p = await openPatient(null);
      patient = p.context;
      await p.page.getByLabel("L'identifiant de la clinique").fill(clinicId);
      const patientRef = (await p.page.getByTestId("patient-ref").textContent()) ?? "";
      expect(patientRef).toMatch(/^tpc1\.[0-9a-f]{64}\.[0-9a-f]{64}$/);
      await expect(p.page.getByText("Sans portefeuille.", { exact: false })).toBeVisible();
      await p.context.close();
      patient = null;

      // 2. The administrator registers the clinic and opens a study.

      const admin = await partyPage(browser, wallet, "/#/admin");
      await admin.getByRole("button", { name: "Connect", exact: true }).click();
      await admin.getByLabel("Secret (64 hexadecimal characters)").fill(d.adminSecret);
      await admin.getByRole("button", { name: "Keep it in this browser" }).click();
      await admin.getByRole("radio", { name: /HRDF's proving service/ }).check();
      await admin.getByLabel("Clinic's name").fill("Satellite clinic 4");
      await admin.getByLabel("Clinic ID").fill(clinicId);
      await admin.getByRole("button", { name: "Register", exact: true }).click();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
      const study = `Patient ${Date.now().toString(36)}`;
      await toView(admin, "studies");
      await admin.getByLabel("Study's name").fill(study);
      await admin.getByLabel("Glucose threshold").fill("140");
      await admin.getByRole("button", { name: "Open the study" }).click();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);

      // The administrator approves a researcher, who opens the three requests used below.
      const researcher = await partyPage(browser, wallet, "/#/researcher");
      await researcher.getByRole("button", { name: "Connect", exact: true }).click();
      await approveResearcher(researcher, admin, "en");
      const [secret1, secret2, secret3] = (await openRequests(researcher, "en", study, 140, 3)).map(
        (code) => Buffer.from(code.split(".")[2] ?? "", "hex"),
      ) as [Buffer, Buffer, Buffer];

      // 3. The clinic records the patient's visit and shows the copy as a QR code.
      // The page reads the ledger again on its own (every 15 s): wait until it shows the registration.
      await expect(clinic.getByTestId("clinic-registered")).toBeVisible({ timeout: 60_000 });
      await clinic.getByRole("radio", { name: /HRDF's proving service/ }).check();
      await clinic.locator("#f-patientRef").fill(patientRef);
      await clinic.locator("#f-localId").fill("AQ-0100");
      await clinic.locator("#f-age").fill("58");
      await clinic.locator("#f-sex").selectOption("F");
      await clinic.locator("#f-language").selectOption("ht");
      for (const [key, value] of Object.entries(VISIT))
        await clinic.locator(`#f-${key}`).fill(value);
      await clinic.getByRole("button", { name: "Check the visit" }).click();
      await clinic.getByRole("button", { name: "Record the visit" }).click();
      await expect(clinic.getByTestId("action-done")).toBeVisible(PROOF);
      const copy = await readQr(clinic, '[data-testid="copy-qr"] svg');
      expect(copy).not.toBeNull();

      // 4. The patient scans it with the camera.
      qrVideo(copy ?? "", video);
      p = await openPatient(video);
      patient = p.context;
      const page = p.page;
      // The same secret was kept: the same pseudonym for the clinic.
      await page.getByLabel("L'identifiant de la clinique").fill(clinicId);
      await expect(page.getByTestId("patient-ref")).toHaveText(patientRef);
      await toView(page, "visits");
      await page.getByRole("button", { name: "Scanner le code QR", exact: true }).click();
      await expect(page.getByTestId("received")).toHaveText(
        "Consultation ajoutée à cet appareil.",
        {
          timeout: 30_000,
        },
      );
      await expect(page.getByTestId("patient-visits")).toContainText("glycémie 142 mg/dL");
      await expect(page.getByTestId("patient-visits")).toContainText(
        "Enregistrée dans le registre.",
      );

      // 5. Consent, paid by HRDF (suggested), proved by HRDF's service.
      await toView(page, "consents");
      await page.getByRole("radio", { name: /Le service de preuve de HRDF/ }).check();
      // Each section shows its own action's result: look only inside the section.
      const consentRegion = page.getByRole("region", { name: "Mes consentements" });
      const answerRegion = page.getByRole("region", { name: "Répondre à un chercheur" });
      const consents = page.getByTestId("patient-consents");
      const row = consents.getByRole("listitem").filter({ hasText: study });
      await expect(page.getByRole("radio", { name: /^HRDF/ }).first()).toBeChecked();
      await row.getByRole("button", { name: "J'accepte" }).click();
      // On a phone, the stages slide up from the bottom and stay in view during the proof.
      const sheet = page.getByTestId("result-panel");
      const stages = sheet.getByRole("list", { name: "Ce qui s'est passé" });
      await expect(sheet).toHaveCSS("position", "fixed");
      await expect(stages).toBeInViewport();
      await expect(stages.locator('[data-state="active"]')).toBeInViewport();
      await expect(consentRegion.getByTestId("action-done")).toBeVisible(PROOF);
      // Done, the sheet folds down to its handle; opened, it shows what went public.
      await expect(stages).toBeHidden();
      await page.getByRole("button", { name: "Voir ce qui s'est passé" }).click();
      await expect(stages).toBeInViewport();
      await expect(sheet.getByRole("region", { name: "Ce qui est devenu public" })).toBeVisible();
      await page.getByRole("button", { name: "Masquer" }).click();
      await expect(stages).toBeHidden();
      await expect(row).toContainText("Consentement donné.");

      // 6. Answer a request, paid by HRDF: the researcher reads yes.
      await toView(page, "requests");
      await page.getByLabel("Code de demande").fill(`tsr1.${studyHex(study)}.${hex(secret1)}`);
      await expect(page.getByTestId("asked")).toContainText(study);
      await page.getByRole("button", { name: "Répondre", exact: true }).click();
      await expect(answerRegion.getByTestId("action-done")).toBeVisible(PROOF);
      let ledger = await ledgerNow(d.indexer, d.contractAddress);
      const answer1 = ledger.answers.lookup(
        pureCircuits.requestKey(secret1, Buffer.from(studyHex(study), "hex")),
      );
      expect(answer1.eligible).toBe(true);
      expect(hex(answer1.study)).toBe(studyHex(study));

      // 7. Answer another request, paid by the researcher: a proof file, paid here by a wallet.
      await page.getByLabel("Code de demande").fill(`tsr1.${studyHex(study)}.${hex(secret2)}`);
      await page.getByRole("radio", { name: /Le chercheur/ }).check();
      const [download] = await Promise.all([
        page.waitForEvent("download", PROOF),
        page.getByRole("button", { name: "Répondre", exact: true }).click(),
      ]);
      await expect(answerRegion.getByTestId("action-file")).toBeVisible();
      const file = JSON.parse(readFileSync(await download.path(), "utf8"));
      expect(file).toMatchObject({
        type: "telesphoros-proof",
        format: 1,
        contract: d.contractAddress,
      });
      ledger = await ledgerNow(d.indexer, d.contractAddress);
      expect(
        ledger.answers.member(
          pureCircuits.requestKey(secret2, Buffer.from(studyHex(study), "hex")),
        ),
      ).toBe(false);
      await wallet.handle("connect", ["undeployed"]);
      const balanced = (await wallet.handle("balanceUnsealedTransaction", [file.tx])) as {
        value: { tx: string };
      };
      expect(await wallet.handle("submitTransaction", [balanced.value.tx])).toEqual({
        ok: true,
        value: null,
      });
      await expect
        .poll(
          async () =>
            (await ledgerNow(d.indexer, d.contractAddress)).answers.member(
              pureCircuits.requestKey(secret2, Buffer.from(studyHex(study), "hex")),
            ),
          {
            timeout: 120_000,
          },
        )
        .toBe(true);

      // 8. HRDF refuses to pay for anything but a patient's action: an administrator's call.
      const dev = await browser.newPage();
      await dev.goto(DEV);
      const proven = await dev.evaluate(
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
          const handle = provers.serviceProver("http://127.0.0.1:8790");
          return call.proveCall(tx, handle);
        },
        { d, name: `Refused ${Date.now().toString(36)}` },
      );
      const refused = await fetch(`${HRDF}/v1/pay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tx: proven }),
      });
      expect(refused.status).toBe(403);
      expect((await refused.json()).error).toContain("not the circuit createStudy");
      await dev.close();

      // 9. Withdraw, paid by the patient's own wallet, after the warning.
      await toView(page, "consents");
      await page
        .getByRole("radio", { name: /Mon propre portefeuille/ })
        .first()
        .check();
      await expect(page.getByTestId("own-wallet-warning").first()).toContainText(
        "relie vos pseudonymes",
      );
      await page.getByRole("button", { name: "Connecter", exact: true }).click();
      await row.getByRole("button", { name: "Je retire" }).click();
      await expect(row).toContainText("Pas de consentement.", PROOF);

      // 10. After withdrawing, an answer is refused before anything is sent.
      await toView(page, "requests");
      await page.getByLabel("Code de demande").fill(`tsr1.${studyHex(study)}.${hex(secret3)}`);
      await expect(page.getByText("Vous n'avez pas consenti à cette étude")).toBeVisible();
      await page.getByRole("radio", { name: /^HRDF/ }).last().check();
      await page.getByRole("button", { name: "Répondre", exact: true }).click();
      await expect(answerRegion.getByRole("alert")).toHaveText(
        "Refusé par le contrat : il n'y a pas de consentement actif pour cette étude. Rien n'a été envoyé.",
        { timeout: 60_000 },
      );
    } finally {
      await patient?.close();
      await wallet.stop();
      rmSync(profile, { recursive: true, force: true });
      rmSync(video, { force: true });
    }
  });
});
