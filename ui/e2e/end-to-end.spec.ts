import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import qrcode from "qrcode-generator";
import { approveResearcher, openRequests } from "./requests";
import { installStandin } from "./standin";
import { openVault, vaultEntry } from "./vault";
import { openFormSections, toView } from "./views";

/*
  Step 7 of doc/PREPROD_UI.md: the whole flow from the built production page, on the devnet, with
  each party in its own browser profile. The administrator opens a study; the clinic records a
  visit and hands its copy by QR code; the patient scans it with the camera, consents, and
  answers with each payer; the researcher reads the answers and pays for a proof file.

  Then the privacy check: every transaction of the run, read back from the indexer as anyone can,
  and the contract's public state, are searched for every secret, each party's taken from its own
  browser's vault. Values that must be public are searched too, as a control. And the timings.
*/

const SETUP = new URL("./.devnet.json", import.meta.url);
const TIMINGS = new URL("./.timings.json", import.meta.url);
const BASE = "http://localhost:4174";
const PROOF = { timeout: 600_000 };
const devnet = () =>
  JSON.parse(readFileSync(SETUP, "utf8")) as {
    contractAddress: string;
    adminSecret: string;
    indexer: string;
  };

const VISIT: Record<string, string> = {
  heartRate: "81",
  oxygen: "96",
  respiratoryRate: "17",
  systolic: "141",
  diastolic: "88",
  temperatureC: "37,1",
  bmi: "30.2",
  hematocrit: "40.5",
  glucose: "163",
  hdl: "41",
  ldl: "139",
  hemoglobin: "12.9",
  creatinine: "1.12",
};

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const studyHex = (name: string) => hex(Buffer.from(name.padEnd(32, " ")));

/** One frame of YUV 4:2:0 video showing `text` as a QR code, for Chromium's fake camera. */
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
        const start = (offset + row * scale + dy) * size + offset + col * scale;
        y.fill(0, start, start + scale);
      }
    }
  }
  const chroma = Buffer.alloc((size / 2) * (size / 2), 128);
  const header = `YUV4MPEG2 W${size} H${size} F10:1 Ip A1:1 C420jpeg\nFRAME\n`;
  writeFileSync(file, Buffer.concat([Buffer.from(header), y, chroma, chroma]));
}

async function readQr(page: Page, selector: string): Promise<string | null> {
  const png = PNG.sync.read(await page.locator(selector).screenshot());
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

/** The timing shown when an action is done: "(proof 7.1 s, payment 21 s, ledger 2.3 s)". */
async function timingOf(
  done: Locator,
): Promise<{ prove: number; pay: number; ledger: number; txId: string }> {
  const text = (await done.textContent()) ?? "";
  const n = [...text.matchAll(/(\d+(?:[.,]\d+)?) s/g)].map((m) => Number(m[1]?.replace(",", ".")));
  const txId = (await done.locator("code").textContent()) ?? "";
  return { prove: n[0] ?? Number.NaN, pay: n[1] ?? Number.NaN, ledger: n[2] ?? Number.NaN, txId };
}

/** The raw bytes of a transaction, read from the indexer by its identifier. */
async function rawTransaction(indexer: string, identifier: string): Promise<Buffer> {
  const res = await fetch(indexer, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: `query ($id: HexEncoded!) { transactions(offset: { identifier: $id }) { ... on RegularTransaction { raw } } }`,
      variables: { id: identifier },
    }),
  });
  const body = (await res.json()) as { data?: { transactions: { raw?: string }[] } };
  const raw = body.data?.transactions[0]?.raw;
  if (!raw) throw new Error(`transaction ${identifier} not found on the indexer`);
  return Buffer.from(raw, "hex");
}

async function publicState(indexer: string, contract: string): Promise<Buffer> {
  const res = await fetch(indexer, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: "query ($a: HexEncoded!) { contractAction(address: $a) { state } }",
      variables: { a: contract },
    }),
  });
  const body = (await res.json()) as { data: { contractAction: { state: string } } };
  return Buffer.from(body.data.contractAction.state, "hex");
}

test.describe("end to end on the devnet", () => {
  test.skip(
    process.env.DEVNET !== "1" || !existsSync(SETUP),
    "set DEVNET=1, with the devnet running and npm run devnet:contract --workspace backend",
  );
  test.describe.configure({ timeout: 3_000_000 });

  test("every party, from the built page, with the privacy check and timings", async ({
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
    const profile = mkdtempSync(join(tmpdir(), "telesphoros-e2e-patient-"));
    const video = `${profile}-qr.y4m`;
    let patientContext: BrowserContext | null = null;
    const timings: Record<string, { prove: number; pay: number; ledger: number }> = {};
    const txs: Record<string, string> = {};
    const record = async (name: string, done: Locator) => {
      const t = await timingOf(done);
      timings[name] = { prove: t.prove, pay: t.pay, ledger: t.ledger };
      txs[name] = t.txId;
    };

    const party = async (path: string, lang: "en" | "fr") => {
      const context = await browser.newContext({ deviceScaleFactor: 2, acceptDownloads: true });
      const page = await context.newPage();
      await page.addInitScript((l) => {
        if (localStorage.getItem("lang") === null) localStorage.setItem("lang", l);
      }, lang);
      await installStandin(page, { wallet });
      await page.goto(path);
      await openVault(page);
      return page;
    };
    const openPatient = async (camera: string | null) => {
      const context = await playwright.chromium.launchPersistentContext(profile, {
        baseURL: BASE,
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
      // The clinic sets up.
      const clinic = await party("/#/clinic/new", "en");
      await clinic.getByRole("button", { name: "Connect", exact: true }).click();
      await clinic.getByLabel("Which site is this?").selectOption("Satellite clinic 1");
      await clinic.getByRole("button", { name: "Create the clinic's secret" }).click();
      const clinicId = (await clinic.getByTestId("clinic-id").textContent()) ?? "";

      // The patient: no wallet, a card for that clinic.
      let p = await openPatient(null);
      patientContext = p.context;
      await p.page.getByLabel("L'identifiant de la clinique").fill(clinicId);
      const patientRef = (await p.page.getByTestId("patient-ref").textContent()) ?? "";
      await p.context.close();
      patientContext = null;

      // The administrator registers the clinic, proved on the device (the default).

      const admin = await party("/#/admin", "en");
      await admin.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(admin.getByTestId("admin-ready")).toBeVisible();
      await expect(admin.getByRole("radio", { name: /^This device/ })).toBeChecked();
      await admin.getByLabel("Clinic's name").fill("Satellite clinic 1");
      await admin.getByLabel("Clinic ID").fill(clinicId);
      await admin.getByRole("button", { name: "Register", exact: true }).click();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
      await record("registerClinic (device)", admin.getByTestId("action-done"));

      // The administrator opens a study, through the proving service from here on.
      await admin.getByRole("radio", { name: /HRDF's proving service/ }).check();
      const study = `E2E ${Date.now().toString(36)}`;
      await toView(admin, "studies");
      await admin.getByLabel("Study's name").fill(study);
      await admin.getByLabel("Glucose threshold").fill("150");
      await admin.getByRole("button", { name: "Open the study" }).click();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
      await record("createStudy", admin.getByTestId("action-done"));

      // The clinic records the visit and shows the copy as a QR code.
      await expect(clinic.getByTestId("clinic-registered")).toBeVisible({ timeout: 60_000 });
      await clinic.getByRole("radio", { name: /HRDF's proving service/ }).check();
      await openFormSections(clinic);
      await clinic.locator("#f-patientRef").fill(patientRef);
      await clinic.locator("#f-localId").fill("AQ-0300");
      await clinic.locator("#f-age").fill("62");
      await clinic.locator("#f-sex").selectOption("F");
      await clinic.locator("#f-language").selectOption("ht");
      for (const [key, value] of Object.entries(VISIT))
        await clinic.locator(`#f-${key}`).fill(value);
      await clinic.locator("#f-otoscope").fill("Tympans normaux.");
      await clinic.getByRole("button", { name: "Check the visit" }).click();
      await clinic.getByRole("button", { name: "Record the visit" }).click();
      await expect(clinic.getByTestId("action-done")).toBeVisible(PROOF);
      await record("recordVisit", clinic.getByTestId("action-done"));
      const copy = (await readQr(clinic, '[data-testid="copy-qr"] svg')) ?? "";
      expect(copy).toContain('"type":"telesphoros-visit"');

      // The patient scans it with the camera, and consents (HRDF pays).
      qrVideo(copy, video);
      p = await openPatient(video);
      patientContext = p.context;
      const patient = p.page;
      await toView(patient, "visits");
      await patient.getByRole("button", { name: "Scanner le code QR", exact: true }).click();
      await expect(patient.getByTestId("received")).toHaveText(
        "Consultation ajoutée à cet appareil.",
        {
          timeout: 30_000,
        },
      );
      await toView(patient, "consents");
      await patient.getByRole("radio", { name: /Le service de preuve de HRDF/ }).check();
      const consentRegion = patient.getByRole("region", { name: "Mes consentements" });
      const answerRegion = patient.getByRole("region", { name: "Répondre à un chercheur" });
      await consentRegion
        .getByRole("listitem")
        .filter({ hasText: study })
        .getByRole("button", { name: "J'accepte" })
        .click();
      await expect(consentRegion.getByTestId("action-done")).toBeVisible(PROOF);
      await record("grantConsent (HRDF pays)", consentRegion.getByTestId("action-done"));

      // HRDF approves the researcher, who opens three requests on the ledger.
      const researcher = await party("/#/researcher", "fr");
      await researcher.getByRole("button", { name: "Connecter", exact: true }).click();
      const researcherId = await approveResearcher(researcher, admin, "fr");
      await record("approveResearcher", admin.getByTestId("action-done"));
      const codes = await openRequests(researcher, "fr", study, 150, 3);
      await record("openRequest", researcher.getByTestId("action-done"));

      // The patient answers each, with a different payer.
      const answer = async (code: string, payer: RegExp) => {
        await patient.getByLabel("Code de demande").fill(code);
        await answerRegion.getByRole("radio", { name: payer }).check();
        await answerRegion.getByRole("button", { name: "Répondre", exact: true }).click();
      };
      await toView(patient, "requests");
      await answer(codes[0] ?? "", /^HRDF/);
      await expect(answerRegion.getByTestId("action-done")).toBeVisible(PROOF);
      await record("proveEligibility (HRDF pays)", answerRegion.getByTestId("action-done"));

      const [proofFile] = await Promise.all([
        patient.waitForEvent("download", PROOF),
        answer(codes[1] ?? "", /^Le chercheur/),
      ]);
      await expect(answerRegion.getByTestId("action-file")).toBeVisible();

      await answerRegion.getByRole("radio", { name: /^Mon propre portefeuille/ }).check();
      await expect(answerRegion.getByTestId("own-wallet-warning")).toBeVisible();
      await answerRegion.getByRole("button", { name: "Connecter", exact: true }).click();
      await answer(codes[2] ?? "", /^Mon propre portefeuille/);
      await expect(answerRegion.getByTestId("action-done")).toBeVisible(PROOF);
      await record("proveEligibility (own wallet)", answerRegion.getByTestId("action-done"));

      // The researcher pays for the proof file, and reads three yes.
      const paidAt = Date.now();
      await toView(researcher, "files");
      await researcher
        .getByLabel("Ouvrir un fichier de preuve")
        .setInputFiles(await proofFile.path());
      await expect(researcher.getByTestId("file-paid")).toBeVisible(PROOF);
      timings["proveEligibility (researcher pays the file)"] = {
        prove: Number.NaN,
        pay: (Date.now() - paidAt) / 1000,
        ledger: Number.NaN,
      };
      txs["proveEligibility (researcher pays the file)"] =
        (await researcher.getByTestId("file-paid").locator("code").textContent()) ?? "";
      await toView(researcher, "answers");
      await researcher.getByRole("button", { name: "Relire le registre" }).click();
      await expect(researcher.getByTestId("researcher-totals")).toHaveText(
        `${study} : 3 oui, 0 non, 0 en attente, 1 participants distincts.`,
      );

      // The privacy check. Each party's secrets, from its own browser's vault.
      const clinicIdentity = (await vaultEntry(clinic, "clinic/identity")) as { secret: string };
      const clinicVisits = (await vaultEntry(clinic, "clinic/visits")) as { salt: string }[];
      const patientSecret = (await vaultEntry(patient, "patient/secret")) as string;
      const researcherSecret = (await vaultEntry(researcher, "researcher/secret")) as string;
      const { decodeCopy } = await import("../src/prod/visitCopy.ts");
      const { openingOf } = await import("../../backend/src/storage/bundle.ts");
      const bundle = decodeCopy(copy);
      if (!bundle) throw new Error("the copy didn't decode");
      const secrets: Record<string, string> = {
        "administrator's secret": d.adminSecret,
        "clinic's secret": clinicIdentity.secret,
        "patient's secret": patientSecret,
        "researcher's secret": researcherSecret,
        "patient's visit pseudonym": patientRef,
        "visit's salt": clinicVisits[0]?.salt ?? "",
        "visit's record hash": hex(openingOf(bundle).record.details),
        ...Object.fromEntries(
          codes.map((c, i) => [`request secret ${i + 1}`, c.split(".")[2] ?? ""]),
        ),
      };
      expect(bundle.salt).toBe(secrets["visit's salt"]);
      const study32 = Buffer.from(studyHex(study), "hex");
      const expected: Record<string, string> = {
        "the patient's pseudonym for the study": hex(
          pureCircuits.consentTag(Buffer.from(patientSecret, "hex"), study32),
        ),
        ...Object.fromEntries(
          codes.map((c, i) => [
            `request key ${i + 1}`,
            hex(pureCircuits.requestKey(Buffer.from(c.split(".")[2] ?? "", "hex"), study32)),
          ]),
        ),
      };

      const blobs: { name: string; bytes: Buffer }[] = [];
      for (const [name, id] of Object.entries(txs)) {
        blobs.push({ name, bytes: await rawTransaction(d.indexer, id) });
      }
      blobs.push({ name: "public state", bytes: await publicState(d.indexer, d.contractAddress) });
      const all = Buffer.concat(blobs.map((b) => b.bytes));
      const leaks = Object.entries(secrets)
        .filter(([, v]) => v !== "" && all.indexOf(Buffer.from(v, "hex")) !== -1)
        .map(([name]) => name);
      expect(leaks, "secrets found on-chain").toEqual([]);
      const missing = Object.entries(expected)
        .filter(([, v]) => all.indexOf(Buffer.from(v, "hex")) === -1)
        .map(([name]) => name);
      expect(missing, "public values not found: the search isn't working").toEqual([]);
      // The clinic's ID itself is nowhere on-chain, not even in its registration: the ledger's tree
      // of clinics keeps only a hash of it, so a visit or an answer can't be tied to a clinic.
      const withClinic = blobs
        .filter((b) => b.bytes.indexOf(Buffer.from(clinicId, "hex")) !== -1)
        .map((b) => b.name);
      expect(withClinic).toEqual([]);
      // Nor is the researcher's ID: a request doesn't say which approved researcher opened it.
      const withResearcher = blobs
        .filter((b) => b.bytes.indexOf(Buffer.from(researcherId, "hex")) !== -1)
        .map((b) => b.name);
      expect(withResearcher).toEqual([]);
      console.log(
        `Privacy: ${blobs.length - 1} transactions and the public state, ${all.length} bytes: ` +
          `${Object.keys(secrets).length} secrets not found, ${Object.keys(expected).length} public values found.`,
      );

      // The timings.
      writeFileSync(
        TIMINGS,
        `${JSON.stringify({ when: new Date().toISOString(), timings }, null, 2)}\n`,
      );
      console.log("Timings (s): action | prove | pay and submit | ledger");
      for (const [name, t] of Object.entries(timings)) {
        console.log(`  ${name} | ${t.prove} | ${Math.round(t.pay * 10) / 10} | ${t.ledger}`);
      }
    } finally {
      await patientContext?.close();
      await wallet.stop();
      rmSync(profile, { recursive: true, force: true });
      rmSync(video, { force: true });
    }
  });
});
