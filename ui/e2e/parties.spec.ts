import { existsSync, readFileSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import type { StandinWallet } from "../../backend/src/standin/wallet.ts";
import { installStandin } from "./standin";
import { openVault } from "./vault";
import { openFormSections, toView } from "./views";

/*
  Step 3 of doc/PREPROD_UI.md, on the built page against the devnet: the administrator registers a
  clinic and opens a study, and the clinic records a visit and hands over its copy. Each party has
  its own browser profile (its own vault); the stand-in wallet pays for both.
*/

const SETUP = new URL("./.devnet.json", import.meta.url);
const devnet = () =>
  JSON.parse(readFileSync(SETUP, "utf8")) as { contractAddress: string; adminSecret: string };

const PROOF = { timeout: 600_000 };

const VISIT: Record<string, string> = {
  heartRate: "78",
  oxygen: "97",
  respiratoryRate: "16",
  systolic: "128",
  diastolic: "82",
  temperatureC: "36,8",
  bmi: "27.4",
  hematocrit: "39.5",
  glucose: "142",
  hdl: "48",
  ldl: "121",
  hemoglobin: "13.1",
  creatinine: "0.92",
};

async function partyPage(browser: Browser, lang: "en" | "fr", wallet: StandinWallet, path: string) {
  const context = await browser.newContext({ deviceScaleFactor: 2, acceptDownloads: true });
  const page = await context.newPage();
  await page.addInitScript((l) => {
    if (localStorage.getItem("lang") === null) localStorage.setItem("lang", l);
  }, lang);
  await installStandin(page, { wallet });
  await page.goto(path);
  await openVault(page);
  return page;
}

/** Decodes the QR code shown in `selector`, from a screenshot. */
async function readQr(page: Page, selector: string): Promise<string | null> {
  const png = PNG.sync.read(await page.locator(selector).screenshot());
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

test.describe("the administrator's and the clinic's pages on the devnet", () => {
  test.skip(
    process.env.DEVNET !== "1" || !existsSync(SETUP),
    "set DEVNET=1, with the devnet running and npm run devnet:contract --workspace backend",
  );
  test.describe.configure({ timeout: 1_500_000 });

  test("register a clinic, open a study, record a visit and hand over its copy", async ({
    browser,
  }) => {
    const d = devnet();
    const { StandinWallet } = await import("../../backend/src/standin/wallet.ts");
    const { GENESIS_SEED } = await import("../../backend/src/midnight/network.ts");
    const wallet = await StandinWallet.create({ seed: GENESIS_SEED, live: true });
    try {
      // The clinic, in French: its secret and ID.
      const clinic = await partyPage(browser, "fr", wallet, "/#/clinic/new");
      await clinic.getByRole("button", { name: "Connecter", exact: true }).click();
      await clinic.getByLabel("Quel site est-ce ?").selectOption("Satellite clinic 2");
      await clinic.getByRole("button", { name: "Créer le secret de la clinique" }).click();
      const clinicId = (await clinic.getByTestId("clinic-id").textContent()) ?? "";
      expect(clinicId).toMatch(/^[0-9a-f]{64}$/);
      await expect(clinic.getByTestId("clinic-not-registered")).toBeVisible();

      // The administrator, in English: a wrong secret is refused at the vault gate, then the right
      // one verifies against the ledger and creates the vault with the secret already stored.
      const adminCtx = await browser.newContext({ deviceScaleFactor: 2, acceptDownloads: true });
      const admin = await adminCtx.newPage();
      await admin.addInitScript(() => {
        if (localStorage.getItem("lang") === null) localStorage.setItem("lang", "en");
      });
      await installStandin(admin, { wallet });
      await admin.goto("/#/admin");
      await expect(admin.locator("#gate-admin-secret")).toBeVisible();
      await admin.locator("#gate-admin-secret").fill("11".repeat(32));
      await admin.locator("#gate-pass").fill("synthetic test passphrase");
      await admin.locator("#gate-again").fill("synthetic test passphrase");
      await admin.locator("form:has(#gate-pass) button[type=submit]").click();
      await expect(admin.getByRole("alert")).toHaveText(
        "This isn't the administrator's secret for this contract.",
      );
      await openVault(admin, undefined, d.adminSecret);
      await admin.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(admin.getByTestId("admin-ready")).toBeVisible();

      // Registering the clinic, proved on the device: the built page's worker.
      await admin.getByLabel("Clinic's name").fill("Satellite clinic 2");
      await admin.getByLabel("Clinic ID").fill(clinicId);
      await admin.getByRole("button", { name: "Register", exact: true }).click();
      await expect(admin.getByText(/Making the proof/)).toBeVisible();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
      console.log(
        `registerClinic on the device: ${await admin.getByTestId("action-done").textContent()}`,
      );
      await expect(admin.getByTestId("admin-clinics")).toContainText("Satellite clinic 2");
      await expect(
        admin.getByTestId("admin-clinics").getByText("On the ledger", { exact: true }),
      ).toBeVisible();

      // Opening a study, proved by the proving service.
      await admin.getByRole("radio", { name: /HRDF's proving service/ }).check();
      const study = `E2E ${Date.now().toString(36)}`;
      await toView(admin, "studies");
      await admin.getByLabel("Study's name").fill(study);
      await admin.getByLabel("Glucose threshold").fill("140");
      // With the keyboard: Ctrl+Enter (⌘+Enter on a Mac) from the last field. The wallet fails to
      // pay this once: the proof is kept, and Retry in the activity pays it without proving again.
      wallet.failNextPayment = true;
      await admin.getByLabel("Glucose threshold").press("ControlOrMeta+Enter");
      // The failure is counted in the status bar, which links to the activity.
      await expect(admin.getByTestId("status-failed")).toHaveText("1 failed", PROOF);
      await admin.getByTestId("status-failed").click();
      const activity = admin.getByRole("region", { name: "Recent activity" });
      const failedRow = activity.getByTestId("activity-row").filter({ hasText: "failed" });
      await expect(failedRow).toBeVisible();
      await expect(activity).toContainText("1 failed");
      await failedRow.getByRole("button", { name: /Retry/ }).click();
      await expect(activity.getByTestId("activity-row").first()).toContainText(
        "on the ledger",
        PROOF,
      );
      await expect(activity.getByRole("button", { name: /Retry/ })).toHaveCount(0);
      await expect(admin.getByTestId("status-failed")).toHaveCount(0);
      await toView(admin, "studies");
      await expect(admin.getByTestId("admin-studies")).toContainText(
        `${study}: glucose at or above 140 mg/dL`,
        PROOF,
      );
      // The same study again is stopped before anything is built.
      await admin.getByLabel("Study's name").fill(study);
      await admin.getByLabel("Glucose threshold").fill("150");
      await admin.getByRole("button", { name: "Open the study" }).click();
      await expect(admin.getByRole("alert")).toHaveText("This study already exists.");

      // The clinic is now registered and records a visit, in French.
      // The page reads the ledger again on its own (every 15 s): wait until it shows the registration.
      await expect(clinic.getByTestId("clinic-registered")).toBeVisible({ timeout: 60_000 });
      await clinic.getByRole("radio", { name: /Le service de preuve de HRDF/ }).check();
      const patientRef = "a5".repeat(32);
      // A first try with mistakes: each is shown on its field.
      await openFormSections(clinic);
      await clinic.locator("#f-glucose").fill("abc");
      await clinic.getByRole("button", { name: "Vérifier la consultation" }).click();
      await expect(clinic.locator("#e-glucose")).toHaveText(
        "Saisissez un nombre, par exemple 36,6 ou 36.6.",
      );
      // Each section of the form says where it stands: the labs have fields to correct.
      const section = (title: string) => clinic.locator("summary").filter({ hasText: title });
      await expect(section("3. Analyses")).toContainText("À corriger");
      await expect(section("4. Médecin")).toContainText("Rempli");
      await clinic.locator("#f-patientRef").fill(patientRef);
      await clinic.locator("#f-localId").fill("AQ-0042");
      await clinic.locator("#f-age").fill("51");
      await clinic.locator("#f-sex").selectOption("F");
      await clinic.locator("#f-language").selectOption("ht");
      await clinic.locator("#f-visitDate").fill("2026-10-30");
      for (const [key, value] of Object.entries(VISIT))
        await clinic.locator(`#f-${key}`).fill(value);
      await clinic.locator("#f-ecg").fill("Rythme sinusal normal.");
      await clinic.getByRole("button", { name: "Vérifier la consultation" }).click();
      for (const title of ["1. Patient", "2. Triage", "3. Analyses", "4. Médecin"])
        await expect(section(title)).toContainText("Rempli");
      await expect(
        clinic.getByRole("heading", { name: /Vérifier la consultation avant/ }),
      ).toBeVisible();
      await clinic.getByRole("button", { name: "Enregistrer la consultation" }).click();
      await expect(clinic.getByTestId("action-done")).toBeVisible(PROOF);
      console.log(
        `recordVisit by the service: ${await clinic.getByTestId("action-done").textContent()}`,
      );

      // The copy: a QR code that decodes to the visit, a file, and Iagon not available yet.
      const fromQr = await readQr(clinic, '[data-testid="copy-qr"] svg');
      expect(fromQr).not.toBeNull();
      const copy = JSON.parse(fromQr ?? "{}");
      expect(copy.type).toBe("telesphoros-visit");
      expect(copy.patientRef).toBe(patientRef);
      expect(copy.clinicId).toBe(clinicId);
      expect(copy.visit.labs.glucose).toBe(142);
      expect(copy.visit.triage.temperatureC).toBe(36.8);
      await expect(clinic.getByRole("radio", { name: /Iagon/ })).toBeDisabled();
      await clinic.getByRole("radio", { name: "Fichier chiffré" }).check();
      await clinic.getByRole("button", { name: "Générer" }).click();
      const [download] = await Promise.all([
        clinic.waitForEvent("download"),
        clinic.getByRole("button", { name: "Télécharger le fichier chiffré" }).click(),
      ]);
      expect(download.suggestedFilename()).toBe("visit-2026-10-30-AQ-0042.json");
      const file = readFileSync(await download.path(), "utf8");
      const parsedFile = JSON.parse(file);
      expect(parsedFile.type).toBe("telesphoros-visit");
      expect(parsedFile.enc).toBe("passphrase");
      expect(file).not.toContain("AQ-0042");
      // The visit is in the clinic's list, its copy still to give.
      await toView(clinic, "all");
      await expect(clinic.getByTestId("visit-row")).toHaveCount(1);
      await toView(clinic, "give");
      await expect(clinic.getByTestId("visit-row")).toHaveCount(1);
      await clinic.getByTestId("visit-row").getByRole("button").click();
      await clinic.getByRole("checkbox", { name: "Le patient a sa copie" }).check();
      await expect(clinic.getByTestId("visit-row")).toHaveCount(0);

      // After a reload the clinic's vault is locked: nothing shows until its passphrase is
      // given, then the clinic is still set up, from its vault.
      await clinic.reload();
      await expect(clinic.locator("#gate-pass")).toBeVisible();
      await expect(clinic.getByTestId("clinic-id")).toHaveCount(0);
      await openVault(clinic);
      await toView(clinic, "new");
      await expect(clinic.getByTestId("clinic-id")).toHaveText(clinicId);
      await toView(clinic, "all");
      await expect(clinic.getByTestId("clinic-visits")).toContainText("AQ-0042");
    } finally {
      await wallet.stop();
    }
  });
});

test.describe("measuring a large circuit on the device", () => {
  test.skip(
    process.env.DEVNET !== "1" || process.env.MEASURE !== "1" || !existsSync(SETUP),
    "set DEVNET=1 and MEASURE=1: about 15 minutes",
  );
  test.describe.configure({ timeout: 2_400_000 });

  test("a clinic records a visit proven on the device", async ({ browser }) => {
    const { StandinWallet } = await import("../../backend/src/standin/wallet.ts");
    const { GENESIS_SEED } = await import("../../backend/src/midnight/network.ts");
    const wallet = await StandinWallet.create({ seed: GENESIS_SEED, live: true });
    try {
      const clinic = await partyPage(browser, "en", wallet, "/#/clinic/new");
      await clinic.getByRole("button", { name: "Connect", exact: true }).click();
      await clinic.getByLabel("Which site is this?").selectOption("Satellite clinic 3");
      await clinic.getByRole("button", { name: "Create the clinic's secret" }).click();
      const clinicId = (await clinic.getByTestId("clinic-id").textContent()) ?? "";

      const admin = await partyPage(browser, "en", wallet, "/#/admin");
      await admin.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(admin.getByTestId("admin-ready")).toBeVisible();
      await admin.getByRole("radio", { name: /HRDF's proving service/ }).check();
      await admin.getByLabel("Clinic's name").fill("Satellite clinic 3");
      await admin.getByLabel("Clinic ID").fill(clinicId);
      await admin.getByRole("button", { name: "Register", exact: true }).click();
      await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);

      // The page reads the ledger again on its own (every 15 s): wait until it shows the registration.

      await expect(clinic.getByTestId("clinic-registered")).toBeVisible({ timeout: 60_000 });
      await openFormSections(clinic);
      await clinic.locator("#f-patientRef").fill("b6".repeat(32));
      await clinic.locator("#f-localId").fill("AQ-0043");
      await clinic.locator("#f-age").fill("63");
      await clinic.locator("#f-sex").selectOption("M");
      await clinic.locator("#f-language").selectOption("fr");
      for (const [key, value] of Object.entries(VISIT))
        await clinic.locator(`#f-${key}`).fill(value);
      await clinic.getByRole("button", { name: "Check the visit" }).click();
      await clinic.getByRole("button", { name: "Record the visit" }).click();
      await expect(clinic.getByTestId("action-done")).toBeVisible({ timeout: 2_100_000 });
      console.log(
        `recordVisit on the device: ${await clinic.getByTestId("action-done").textContent()}`,
      );
    } finally {
      await wallet.stop();
    }
  });
});
