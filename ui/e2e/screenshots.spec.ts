import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import qrcode from "qrcode-generator";
import { approveResearcher, openRequests } from "./requests";
import { installStandin } from "./standin";
import { openVault } from "./vault";
import { toView } from "./views";

/*
  Screenshots of the production page for doc/SCREENSHOTS.md and doc/UX_FLOW.md, taken from the
  built page on the devnet while the parties go through the whole flow with real proofs. Two
  patients: one on a phone, one on a computer (with its webcam), so both are shown. Run with
  SCREENSHOTS=1 and DEVNET=1, on a fresh contract. Every value in them is synthetic.
*/

const SETUP = new URL("./.devnet.json", import.meta.url);
// A file path, not URL.pathname: the project's path has spaces, which a URL keeps encoded as %20.
// The documentation lives in the planning repository, next to this one; SCREENSHOTS_DIR overrides it.
const OUT =
  process.env.SCREENSHOTS_DIR ??
  fileURLToPath(
    new URL(
      "../../../midnight-dapp-dev-planning/projects/solutions/telesphoros/doc/branches/metis-design/screenshots/",
      import.meta.url,
    ),
  );
const BASE = "http://localhost:4174";
const PROOF = { timeout: 600_000 };
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
type Size = { width: number; height: number };

/** A visit, with the glucose that decides the answer (the study's threshold is 150 mg/dL). */
const visitWith = (glucose: string): Record<string, string> => ({
  heartRate: "81",
  oxygen: "96",
  respiratoryRate: "17",
  systolic: "141",
  diastolic: "88",
  temperatureC: "37.1",
  bmi: "30.2",
  hematocrit: "40.5",
  glucose,
  hdl: "41",
  ldl: "139",
  hemoglobin: "12.9",
  creatinine: "1.12",
});

/**
 * A whole page from its top: the detail panel stays in view as the page scrolls, so a page left
 * scrolled down would show it lower than it is when the page opens. In a whole-page picture the
 * title bar and the status bar would be drawn where the screen ends, in the middle of the page:
 * they are put back in the page's flow for the picture.
 */
const shot = async (page: Page, name: string, fullPage = true) => {
  if (!fullPage) {
    await page.screenshot({ path: join(OUT, `${name}.png`), animations: "disabled" });
    return;
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const style = await page.addStyleTag({
    content:
      ".titlebar, .statusbar, .sidebar, .detail-panel { position: static !important; height: auto !important; max-height: none !important; }",
  });
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage, animations: "disabled" });
  await style.evaluate((el) => (el as Element).remove());
};

/** One 1920 × 1080 frame of YUV 4:2:0 video showing `text` as a QR code, for Chromium's fake camera. */
function qrVideo(text: string, file: string) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const w = 1920;
  const h = 1080;
  const scale = Math.floor((h - 80) / n);
  const left = Math.floor((w - n * scale) / 2);
  const top = Math.floor((h - n * scale) / 2);
  const y = Buffer.alloc(w * h, 255);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if (!qr.isDark(row, col)) continue;
      for (let dy = 0; dy < scale; dy++) {
        const start = (top + row * scale + dy) * w + left + col * scale;
        y.fill(0, start, start + scale);
      }
    }
  }
  const chroma = Buffer.alloc((w / 2) * (h / 2), 128);
  const header = `YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\nFRAME\n`;
  writeFileSync(file, Buffer.concat([Buffer.from(header), y, chroma, chroma]));
}

async function readQr(page: Page, selector: string): Promise<string | null> {
  const png = PNG.sync.read(await page.locator(selector).screenshot());
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

test.skip(
  process.env.SCREENSHOTS !== "1" || process.env.DEVNET !== "1" || !existsSync(SETUP),
  "set SCREENSHOTS=1 and DEVNET=1, with the devnet running",
);
test.setTimeout(3_600_000);

test("screenshots of every page, through the whole flow", async ({ browser, playwright }) => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const d = JSON.parse(readFileSync(SETUP, "utf8")) as { adminSecret: string };
  const { StandinWallet } = await import("../../backend/src/standin/wallet.ts");
  const { GENESIS_SEED } = await import("../../backend/src/midnight/network.ts");
  const wallet = await StandinWallet.create({ seed: GENESIS_SEED, live: true });
  const work = mkdtempSync(join(tmpdir(), "telesphoros-shots-"));
  const open: BrowserContext[] = [];

  const party = async (
    path: string,
    lang: "en" | "fr",
    colorScheme: "light" | "dark" = "light",
    /** A screenshot of the page's vault, before it is made. */
    vaultShot?: string,
  ) => {
    // Twice the pixel density: sharper screenshots, and the clinic's QR code readable by jsQR.
    const context = await browser.newContext({
      viewport: DESKTOP,
      deviceScaleFactor: 2,
      colorScheme,
      acceptDownloads: true,
    });
    const page = await context.newPage();
    await page.addInitScript((l) => {
      if (localStorage.getItem("lang") === null) localStorage.setItem("lang", l);
    }, lang);
    await installStandin(page, { wallet });
    await page.goto(path);
    if (vaultShot) {
      await expect(page.locator("#gate-again")).toBeVisible();
      await shot(page, vaultShot);
    }
    if (path !== "/") await openVault(page);
    return page;
  };

  /**
   * A patient's own browser, kept on disk so it keeps its vault when restarted with a camera
   * playing the clinic's QR code.
   */
  const patientBrowser = (name: string, size: Size) => {
    const profile = join(work, name);
    let context: BrowserContext | null = null;
    return {
      async open(camera: string | null, lang: "en" | "fr" = "en") {
        if (context) await context.close();
        context = await playwright.chromium.launchPersistentContext(profile, {
          baseURL: BASE,
          viewport: size,
          deviceScaleFactor: 2,
          colorScheme: "light",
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
        open.push(context);
        const page = context.pages()[0] ?? (await context.newPage());
        await page.addInitScript((l) => localStorage.setItem("lang", l), lang);
        await installStandin(page, { wallet });
        await page.goto("/#/patient");
        await openVault(page);
        return page;
      },
    };
  };
  const phone = patientBrowser("patient-phone", PHONE);
  const computer = patientBrowser("patient-computer", DESKTOP);

  try {
    // Home, before and after connecting a wallet.
    const home = await party("/", "en");
    await expect(home.getByTestId("vault-ready")).toBeVisible();
    await shot(home, "01-home");
    await home.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(home.getByTestId("wallet-details")).toBeVisible();
    await shot(home, "02-home-wallet-connected");

    // The clinic sets up and shows its ID.
    const clinic = await party("/#/clinic", "en");
    await clinic.getByRole("button", { name: "Connect", exact: true }).click();
    await shot(clinic, "05-clinic-setup");
    await clinic.getByLabel("Which site is this?").selectOption("Satellite clinic 2");
    await clinic.getByRole("button", { name: "Create the clinic's secret" }).click();
    const clinicId = (await clinic.getByTestId("clinic-id").textContent()) ?? "";
    await expect(clinic.getByTestId("clinic-not-registered")).toBeVisible();
    await shot(clinic, "06-clinic-id-not-registered");

    // Each patient's card for that clinic: one on a phone, one on a computer.
    let onPhone = await phone.open(null);
    await onPhone.getByLabel("The clinic's ID").fill(clinicId);
    const phoneRef = (await onPhone.getByTestId("patient-ref").textContent()) ?? "";
    await shot(onPhone, "10-patient-card-phone", false);
    let onComputer = await computer.open(null);
    await onComputer.getByLabel("The clinic's ID").fill(clinicId);
    const computerRef = (await onComputer.getByTestId("patient-ref").textContent()) ?? "";
    await shot(onComputer, "20-patient-computer-card");

    // The administrator imports the secret, registers the clinic and opens a study.
    const admin = await party("/#/admin", "en", "light", "02a-vault-create");
    await admin.getByRole("button", { name: "Connect", exact: true }).click();
    await shot(admin, "03-admin-import-secret");
    await admin.getByLabel("Secret (64 hexadecimal characters)").fill(d.adminSecret);
    await admin.getByRole("button", { name: "Keep it in this browser" }).click();
    await admin.getByRole("radio", { name: /HRDF's proving service/ }).check();
    await admin.getByLabel("Clinic's name").fill("Satellite clinic 2");
    await admin.getByLabel("Clinic ID").fill(clinicId);
    await admin.getByRole("button", { name: "Register", exact: true }).click();
    await expect(admin.getByText(/Making the proof/)).toBeVisible();
    await shot(admin, "04a-admin-proving");
    await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
    const study = "FIU diabetes 2026";
    await toView(admin, "studies");
    await admin.getByLabel("Study's name").fill(study);
    await admin.getByLabel("Glucose threshold").fill("150");
    await admin.getByRole("button", { name: "Open the study" }).click();
    await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
    await shot(admin, "04b-admin-clinic-and-study");

    // The clinic records the phone patient's visit: the form, the review, the copy as a QR code.
    await expect(clinic.getByTestId("clinic-registered")).toBeVisible({ timeout: 60_000 });
    await clinic.getByRole("radio", { name: /HRDF's proving service/ }).check();
    const fill = async (ref: string, localId: string, glucose: string) => {
      await clinic.locator("#f-patientRef").fill(ref);
      await clinic.locator("#f-localId").fill(localId);
      await clinic.locator("#f-age").fill("62");
      await clinic.locator("#f-sex").selectOption("F");
      await clinic.locator("#f-language").selectOption("ht");
      for (const [key, value] of Object.entries(visitWith(glucose))) {
        await clinic.locator(`#f-${key}`).fill(value);
      }
      await clinic.locator("#f-ecg").fill("Normal sinus rhythm.");
      await clinic.locator("#f-otoscope").fill("Normal eardrums.");
    };
    await fill(phoneRef, "AQ-0412", "163");
    await shot(clinic, "07-clinic-visit-form");
    await clinic.getByRole("button", { name: "Check the visit" }).click();
    await shot(clinic, "08-clinic-review");
    await clinic.getByRole("button", { name: "Record the visit" }).click();
    await expect(clinic.getByTestId("action-done")).toBeVisible(PROOF);
    await shot(clinic, "09-clinic-visit-copy-qr");
    const phoneCopy = (await readQr(clinic, '[data-testid="copy-qr"] svg')) ?? "";
    expect(phoneCopy, "the clinic's QR code couldn't be read").toContain(
      '"type":"telesphoros-visit"',
    );

    // And the computer patient's visit, with a glucose under the study's threshold.
    await clinic.getByRole("button", { name: "Enter another visit" }).click();
    await fill(computerRef, "AQ-0413", "128");
    await clinic.getByRole("button", { name: "Check the visit" }).click();
    await clinic.getByRole("button", { name: "Record the visit" }).click();
    await expect(clinic.getByTestId("action-done")).toBeVisible(PROOF);
    const computerCopy = (await readQr(clinic, '[data-testid="copy-qr"] svg')) ?? "";
    expect(computerCopy).toContain(computerRef);

    // The phone patient scans the copy with the camera and consents.
    const phoneVideo = join(work, "phone.y4m");
    qrVideo(phoneCopy, phoneVideo);
    onPhone = await phone.open(phoneVideo);
    await toView(onPhone, "visits");
    await onPhone.getByRole("button", { name: "Scan the QR code", exact: true }).click();
    await expect(onPhone.locator("video")).toBeVisible();
    await shot(onPhone, "11-patient-scanning-phone", false);
    await expect(onPhone.getByTestId("received")).toHaveText("Visit added to this device.", {
      timeout: 30_000,
    });
    await shot(onPhone, "12-patient-visit-added-phone");
    await toView(onPhone, "consents");
    await onPhone.getByRole("radio", { name: /HRDF's proving service/ }).check();
    const phoneConsents = onPhone.getByRole("region", { name: "My consents" });
    await phoneConsents
      .getByRole("listitem")
      .filter({ hasText: study })
      .getByRole("button", { name: "I agree" })
      .click();
    // While the proof is made, its stages slide up from the bottom of the phone's screen.
    await expect(
      onPhone.getByTestId("result-panel").locator('[data-state="active"]'),
    ).toBeInViewport();
    await shot(onPhone, "13a-patient-proving-sheet-phone", false);
    await expect(phoneConsents.getByTestId("action-done")).toBeVisible(PROOF);
    await shot(onPhone, "13-patient-consent-phone");

    // The computer patient does the same, with the computer's webcam.
    const computerVideo = join(work, "computer.y4m");
    qrVideo(computerCopy, computerVideo);
    onComputer = await computer.open(computerVideo);
    await toView(onComputer, "visits");
    await onComputer.getByRole("button", { name: "Scan the QR code", exact: true }).click();
    await expect(onComputer.locator("video")).toBeVisible();
    await onComputer.getByRole("region", { name: "Receive a visit" }).scrollIntoViewIfNeeded();
    await shot(onComputer, "21-patient-computer-scanning", false);
    await expect(onComputer.getByTestId("received")).toHaveText("Visit added to this device.", {
      timeout: 30_000,
    });
    await shot(onComputer, "22-patient-computer-visit-added");
    await toView(onComputer, "consents");
    await onComputer.getByRole("radio", { name: /HRDF's proving service/ }).check();
    const computerConsents = onComputer.getByRole("region", { name: "My consents" });
    await computerConsents
      .getByRole("listitem")
      .filter({ hasText: study })
      .getByRole("button", { name: "I agree" })
      .click();
    await expect(computerConsents.getByTestId("action-done")).toBeVisible(PROOF);
    await shot(onComputer, "23-patient-computer-consent");

    // HRDF approves the researcher, who opens four requests: two for each patient.
    const researcher = await party("/#/researcher", "en");
    await researcher.getByRole("button", { name: "Connect", exact: true }).click();
    await researcher.getByRole("button", { name: "Make my identity" }).click();
    await shot(researcher, "16a-researcher-identity");
    await approveResearcher(researcher, admin, "en");
    await shot(admin, "04c-admin-researcher-approved");
    const codes = await openRequests(researcher, "en", study, 150, 4);
    await shot(researcher, "16-researcher-request");

    // Each patient answers twice: HRDF pays once, the researcher once (a proof file).
    const answerTwice = async (
      page: Page,
      first: string,
      second: string,
      names: [string, string, string],
    ) => {
      await toView(page, "requests");
      const answer = page.getByRole("region", { name: "Answer a researcher" });
      await page.getByLabel("Request code").fill(first);
      await answer.getByRole("radio", { name: /^My own wallet/ }).check();
      await expect(answer.getByTestId("own-wallet-warning")).toBeVisible();
      await shot(page, names[0]);
      await answer.getByRole("radio", { name: /^HRDF/ }).check();
      await answer.getByRole("button", { name: "Answer", exact: true }).click();
      await expect(answer.getByTestId("action-done")).toBeVisible(PROOF);
      await shot(page, names[1]);
      await page.getByLabel("Request code").fill(second);
      await answer.getByRole("radio", { name: /^The researcher/ }).check();
      const [file] = await Promise.all([
        page.waitForEvent("download", PROOF),
        answer.getByRole("button", { name: "Answer", exact: true }).click(),
      ]);
      await expect(answer.getByTestId("action-file")).toBeVisible();
      await shot(page, names[2]);
      return file.path();
    };
    const phoneFile = await answerTwice(onPhone, codes[0] ?? "", codes[1] ?? "", [
      "14-patient-answer-payers-phone",
      "14b-patient-answered-phone",
      "15-patient-proof-file-phone",
    ]);
    const computerFile = await answerTwice(onComputer, codes[2] ?? "", codes[3] ?? "", [
      "24-patient-computer-answer-payers",
      "25-patient-computer-answered",
      "26-patient-computer-proof-file",
    ]);

    // The researcher pays for both files and reads the answers: yes for one patient, no for the other.
    // The "paid" line stays from the first file until the second is paid: wait for a new ID.
    let lastPaid = "";
    await toView(researcher, "files");
    for (const file of [phoneFile, computerFile]) {
      await researcher.getByLabel("Open a proof file").setInputFiles(file);
      const paid = researcher.getByTestId("file-paid").locator("code");
      await expect(paid).not.toHaveText(lastPaid, PROOF);
      await expect(paid).toHaveText(/^[0-9a-f]+$/, PROOF);
      lastPaid = (await paid.textContent()) ?? "";
    }
    await toView(researcher, "answers");
    await researcher.getByRole("button", { name: "Read the ledger again" }).click();
    await expect(researcher.getByTestId("researcher-totals")).toHaveText(
      `${study}: 2 yes, 2 no, 0 waiting, 2 distinct participants.`,
      { timeout: 60_000 },
    );
    await shot(researcher, "17-researcher-answers");

    // The phone patient's page in French, and the home page in night mode.
    onPhone = await phone.open(null, "fr");
    await toView(onPhone, "visits");
    await expect(onPhone.getByTestId("patient-visits")).toBeVisible();
    await shot(onPhone, "18-patient-french-phone");
    const night = await party("/", "en", "dark");
    await night.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(night.getByTestId("wallet-details")).toBeVisible();
    await shot(night, "19-home-night-mode");
  } finally {
    for (const context of open) await context.close().catch(() => {});
    await wallet.stop();
    rmSync(work, { recursive: true, force: true });
  }
});
