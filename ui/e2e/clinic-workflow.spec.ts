import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ContractState } from "@midnight-ntwrk/compact-runtime";
import { expect, type Page, test } from "@playwright/test";
import {
  Contract,
  pureCircuits,
} from "@telesphoros/contract/managed/telesphoros/contract/index.js";
import { Simulator } from "../../contract/src/simulator.ts";
import { witnesses } from "../../contract/src/witnesses.ts";
import { installStandin } from "./standin";
import { openVault } from "./vault";
import { toView } from "./views";

/*
  End-to-end browser verification and local dated screenshot capture for Section 6:
  Multi-station clinic workflow (Welcome -> Nurse -> Triage -> Labs -> Doctor), station PIN
  logins, welcome-desk Researcher QR Dispenser, and Patient unified Scan QR / Pending visit /
  Guest mode. Runs locally against the built production app without requiring a devnet.
  Set SCREENSHOTS=1 to write the dated PNG series to doc/screenshots/2026-12-08-clinic-workflow/.
*/

const SAVE_SHOTS = process.env.SCREENSHOTS === "1";
const OUT =
  process.env.SCREENSHOTS_DIR ??
  fileURLToPath(
    new URL(
      "../../../midnight-dapp-dev-planning/projects/solutions/telesphoros/doc/screenshots/2026-12-08-clinic-workflow/",
      import.meta.url,
    ),
  );

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const STUDY_HEX = "4649552064696162657465732032303236202020202020202020202020202020";
const REQ_CODE_1 = `tsr1.${STUDY_HEX}.${"aa".repeat(32)}`;
const REQ_CODE_2 = `tsr1.${STUDY_HEX}.${"bb".repeat(32)}`;

async function shot(page: Page, name: string, fullPage = true) {
  if (!SAVE_SHOTS) return;
  await page.evaluate(() => window.scrollTo(0, 0));
  if (!fullPage) {
    await page.screenshot({ path: join(OUT, `${name}.png`), animations: "disabled" });
    return;
  }
  const style = await page.addStyleTag({
    content:
      ".titlebar, .statusbar, .bottombar, .sidebar, .detail-panel { position: static !important; height: auto !important; max-height: none !important; }",
  });
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true, animations: "disabled" });
  await style.evaluate((el) => (el as Element).remove());
}

test.describe("Multi-station clinic workflow and welcome-desk researcher scan", () => {
  test("full 5-station clinic pipeline, PIN isolation, dispenser, and patient mobile welcome-desk flow", async ({
    browser,
  }) => {
    if (SAVE_SHOTS) {
      rmSync(OUT, { recursive: true, force: true });
      mkdirSync(OUT, { recursive: true });
    }
    const work = mkdtempSync(join(tmpdir(), "telesphoros-wf-"));
    const packPath = join(work, "fiu-diabetes-pack.json");
    writeFileSync(
      packPath,
      JSON.stringify(
        {
          type: "telesphoros-request-pack",
          format: 1,
          study: STUDY_HEX,
          studyName: "FIU diabetes 2026",
          createdAt: "2026-12-08T04:00:00Z",
          codes: [REQ_CODE_1, REQ_CODE_2],
        },
        null,
        2,
      ),
    );

    const clinicCtx = await browser.newContext({ viewport: DESKTOP });
    const patientCtx = await browser.newContext({ viewport: PHONE });

    try {
      // Shared local contract simulator so Clinic, Patient, and Researcher see a live ledger
      const adminSecret = new Uint8Array(32).fill(0x5a);
      const researcherSecret = new Uint8Array(32).fill(0x33);
      const sim = await Simulator.deploy(
        new Contract(witnesses),
        { secretKey: adminSecret, visit: null },
        pureCircuits.adminId(adminSecret),
      );
      await sim.call("createStudy", new Uint8Array(Buffer.from(STUDY_HEX, "hex")), 126n);
      await sim.call("approveResearcher", pureCircuits.researcherId(researcherSecret));
      sim.privateState = { secretKey: researcherSecret, visit: null };
      await sim.call(
        "openRequest",
        pureCircuits.requestKey(
          new Uint8Array(Buffer.from("aa".repeat(32), "hex")),
          new Uint8Array(Buffer.from(STUDY_HEX, "hex")),
        ),
      );
      await sim.call(
        "openRequest",
        pureCircuits.requestKey(
          new Uint8Array(Buffer.from("bb".repeat(32), "hex")),
          new Uint8Array(Buffer.from(STUDY_HEX, "hex")),
        ),
      );
      sim.privateState = { secretKey: adminSecret, visit: null };
      const serializeState = () => {
        const cs = new ContractState();
        cs.data = sim.state;
        return Buffer.from(cs.serialize()).toString("hex");
      };
      let stateHex = serializeState();
      const mockIndexer = async (page: Page) => {
        await page.route(/graphql|\/v1\/indexer/, async (route) => {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              data: { contractAction: { state: stateHex, zswapState: "" } },
            }),
          });
        });
      };

      // --- 1. Clinic sets up site & opens Stations workspace ---
      const clinic = await clinicCtx.newPage();
      await mockIndexer(clinic);
      await clinic.goto("/#/clinic/new");
      await openVault(clinic);
      await clinic.locator("#clinic-site").selectOption("Aquin Community Hospital");
      await clinic.getByRole("button", { name: "Create the clinic's secret" }).click();
      const clinicId = (await clinic.getByTestId("clinic-id").textContent())?.trim() ?? "";
      expect(clinicId).toMatch(/^[0-9a-f]{64}$/);
      await sim.call("registerClinic", new Uint8Array(Buffer.from(clinicId, "hex")));
      stateHex = serializeState();

      // --- 2. Patient on phone derives their Clinic Card for Aquin ---
      const patient = await patientCtx.newPage();
      await mockIndexer(patient);
      await patient.goto("/#/patient/card");
      await openVault(patient);
      await expect(patient.getByTestId("patient-unified-scan")).toBeVisible();
      await patient.locator("#card-clinic").fill(`tsc1.${clinicId}`);
      const patientCard = (await patient.getByTestId("patient-ref").textContent())?.trim() ?? "";
      expect(patientCard).toMatch(/^tpc1\.[0-9a-f]{64}\.[0-9a-f]{64}$/);
      await shot(patient, "10-patient-phone-card");

      // --- 3. Clinic Welcome Desk: import Researcher Request Pack & check in patient ---
      await clinic.goto("/#/clinic/stations");
      await expect(clinic.getByTestId("stations-workspace")).toBeVisible();
      await expect(clinic.getByText(/The ledger couldn't be read/)).toHaveCount(0);
      await clinic.getByTestId("dispenser-import-input").setInputFiles(packPath);
      await expect(clinic.getByTestId("dispenser-code")).toHaveText(REQ_CODE_1);
      await expect(clinic.getByTestId("dispenser-remaining")).toContainText("2 of 2");

      // Fill Welcome desk check-in form
      await clinic.locator("#checkin-card").fill(patientCard);
      await clinic.locator("#checkin-localId").fill("SYN-0412");
      await clinic.locator("#checkin-age").fill("47");
      await clinic.locator("#checkin-sex").selectOption("F");
      await clinic.locator("#checkin-lang").selectOption("ht");
      await shot(clinic, "01-clinic-welcome-desk");
      await clinic.getByRole("button", { name: "Check in and send to nurse" }).click();
      await expect(clinic.getByTestId("station-status")).toContainText("AQ-0001");

      // --- 4. First-time patient scans the Welcome Desk Researcher QR (0 visits yet -> Pending visit) ---
      await toView(patient, "requests");
      await patient.locator("#request-code").fill(REQ_CODE_1);
      await expect(patient.getByTestId("asked")).toContainText("FIU diabetes 2026");
      await patient.getByTestId("save-pending-request").click();
      await expect(patient.getByTestId("pending-requests-list")).toBeVisible();
      await shot(patient, "11-patient-phone-pending-request");

      // Shared tablet Guest Mode check on patient phone
      await patient.getByTestId("patient-guest-toggle").click();
      await expect(patient.getByTestId("patient-guest-banner")).toBeVisible();
      await shot(patient, "12-patient-phone-guest-mode");
      await patient.getByTestId("patient-guest-done").click();
      await expect(patient.locator("#gate-pass")).toBeVisible();

      // Advance the welcome-desk dispenser for the next patient
      await clinic.getByTestId("dispenser-next-btn").click();
      await expect(clinic.getByTestId("dispenser-code")).toHaveText(REQ_CODE_2);
      await expect(clinic.getByTestId("dispenser-remaining")).toContainText("1 of 2");

      // --- 5. Configure 5 Station PIN logins ---
      await clinic.getByTestId("staff-manage-btn").click();
      const staffMembers: readonly [string, string, string][] = [
        ["Claire", "welcome", "1111"],
        ["Nadia", "nurse", "2222"],
        ["Paul", "triage", "3333"],
        ["Marc", "labs", "4444"],
        ["Dr. Marie", "doctor", "9999"],
      ];
      for (const [name, role, pin] of staffMembers) {
        await clinic.locator("#new-staff-name").fill(name);
        await clinic.locator("#new-staff-role").selectOption(role);
        await clinic.locator("#new-staff-pin").fill(pin);
        await clinic.getByTestId("staff-add-submit").click();
        await expect(clinic.getByTestId("staff-list")).toContainText(name);
      }
      await shot(clinic, "02-clinic-staff-setup");

      // Reload / re-enter via another view to hit the PIN login gate
      await toView(clinic, "today");
      await toView(clinic, "stations");
      await expect(clinic.getByTestId("staff-login-gate")).toBeVisible();
      await shot(clinic, "03-clinic-pin-login");

      const signInStation = async (labelPart: string, pin: string) => {
        const option = await clinic
          .locator("#staff-login-who option")
          .evaluateAll(
            (opts, part) =>
              opts.find((o) => o.textContent?.includes(part))?.getAttribute("value") ?? "",
            labelPart,
          );
        await clinic.locator("#staff-login-who").selectOption(option);
        await clinic.locator("#staff-login-pin").fill(pin);
        await clinic.getByRole("button", { name: "Sign in" }).click();
        await expect(clinic.getByTestId("staff-chip")).toContainText(labelPart);
      };

      // --- 6. Welcome desk login verifies least-privilege role isolation ---
      await signInStation("Claire", "1111");
      await expect(clinic.getByTestId("station-tab-nurse")).toBeDisabled();
      await expect(clinic.getByTestId("station-tab-doctor")).toBeDisabled();
      await clinic.getByTestId("draft-row").first().getByRole("button").click();
      await shot(clinic, "04-clinic-welcome-isolated");
      await clinic.getByTestId("staff-switch-btn").click();

      // --- 7. Nurse signs in and collects constants ---
      await signInStation("Nadia", "2222");
      await clinic.getByTestId("station-draft-row").first().getByRole("button").click();
      await clinic.locator("#st-heartRate").fill("79");
      await clinic.locator("#st-oxygen").fill("97");
      await clinic.locator("#st-respiratoryRate").fill("16");
      await clinic.locator("#st-systolic").fill("134");
      await clinic.locator("#st-diastolic").fill("86");
      await clinic.locator("#st-temperatureC").fill("36.9");
      await clinic.locator("#st-bmi").fill("27.4");
      await shot(clinic, "05-clinic-nurse-constants");
      await clinic.getByTestId("nurse-send-triage").click();
      await clinic.getByTestId("staff-switch-btn").click();

      // --- 8. Triage signs in, reviews Nurse constants, sets urgency ---
      await signInStation("Paul", "3333");
      await clinic.getByTestId("station-draft-row").first().getByRole("button").click();
      await expect(clinic.getByText("79 bpm")).toBeVisible();
      await clinic.locator("#triage-priority").selectOption("urgent");
      await clinic.locator("#triage-complaint").fill("Headache and elevated thirst");
      await clinic.locator("#triage-notes").fill("Priority fasting glucose panel requested.");
      await shot(clinic, "06-clinic-triage");
      await clinic.getByTestId("triage-advance").click();
      await clinic.getByTestId("staff-switch-btn").click();

      // --- 9. Labs signs in, saves partial draft (half-filled ring), then completes ---
      await signInStation("Marc", "4444");
      await clinic.getByTestId("station-draft-row").first().getByRole("button").click();
      await clinic.locator("#st-glucose").fill("168");
      await clinic.getByTestId("labs-save-partial").click();
      await expect(clinic.getByText("Partial draft", { exact: true })).toBeVisible();
      await shot(clinic, "07-clinic-labs-partial");

      await clinic.locator("#st-hematocrit").fill("40.2");
      await clinic.locator("#st-hdl").fill("42");
      await clinic.locator("#st-ldl").fill("132");
      await clinic.locator("#st-hemoglobin").fill("12.8");
      await clinic.locator("#st-creatinine").fill("1.04");
      await clinic.getByTestId("labs-send-doctor").click();
      await clinic.getByTestId("staff-switch-btn").click();

      // --- 10. Doctor signs in, views consolidated chart + audit trail + pre-commit review ---
      await signInStation("Dr. Marie", "9999");
      await clinic.getByTestId("station-draft-row").first().getByRole("button").click();
      await expect(clinic.getByText("168 mg/dL")).toBeVisible();
      await expect(clinic.getByTestId("station-audit")).toContainText("Nadia");
      await expect(clinic.getByTestId("station-audit")).toContainText("Marc");
      await clinic.locator("#doc-ecg").fill("Normal sinus rhythm");
      await clinic.locator("#doc-otoscope").fill("Tympanic membranes clear");
      await clinic.locator("#doc-clinical").fill("Elevated fasting glucose; lifestyle counseling.");
      await clinic.getByTestId("doctor-review-btn").click();
      await expect(clinic.getByText(/What becomes public: one salted commitment/)).toBeVisible();
      await shot(clinic, "08-clinic-doctor-review");

      // --- 11. French + Night mode verification ---
      await clinic.getByRole("button", { name: "Passer en français" }).click();
      await clinic.getByRole("switch", { name: /Mode nuit/i }).click();
      await expect(clinic.getByText(/Ce qui devient public/)).toBeVisible();
      await shot(clinic, "09-clinic-french-night");

      // --- 12. Researcher batch request generator & Export Request Pack ---
      const researcherCtx = await browser.newContext({ viewport: DESKTOP });
      try {
        const researcher = await researcherCtx.newPage();
        await mockIndexer(researcher);
        await installStandin(researcher);
        await researcher.goto("/#/researcher/new");
        await openVault(researcher);
        await researcher.getByRole("button", { name: "Connect", exact: true }).click();
        await researcher.getByRole("button", { name: "Make my identity" }).click();
        const researcherId = (await researcher.getByTestId("researcher-id").textContent())?.trim();
        expect(researcherId).toMatch(/^[0-9a-f]{64}$/);
        await sim.call("approveResearcher", new Uint8Array(Buffer.from(researcherId ?? "", "hex")));
        stateHex = serializeState();
        await researcher.getByRole("button", { name: "Check again" }).click();
        await expect(researcher.getByTestId("researcher-approved")).toBeVisible();
        await researcher.locator("#request-study").selectOption(STUDY_HEX);
        await researcher.locator("#request-batch").selectOption("10");
        await expect(researcher.getByTestId("export-request-pack")).toBeVisible();
        await shot(researcher, "13-researcher-pack-export");
      } finally {
        await researcherCtx.close();
      }
    } finally {
      await clinicCtx.close();
      await patientCtx.close();
      rmSync(work, { recursive: true, force: true });
    }
  });
});
