import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createClinicHub, type HubVisitDraft } from "./hub.js";

const CARD = `tpc1.${"11".repeat(32)}.${"22".repeat(32)}`;

const makeDraft = (id: string): HubVisitDraft => ({
  id,
  patientCard: CARD,
  patientRef: "11".repeat(32),
  encPub: "22".repeat(32),
  stage: "nurse",
  createdAt: "2026-12-08T08:00:00Z",
  updatedAt: "2026-12-08T08:00:00Z",
  checkIn: { localId: "SYN-0042", age: "46", sex: "F", language: "ht", visitDate: "2026-12-08" },
  constants: {
    heartRate: "",
    oxygen: "",
    respiratoryRate: "",
    systolic: "",
    diastolic: "",
    temperatureC: "",
    bmi: "",
  },
  triage: { priority: "", chiefComplaint: "", notes: "", skipLabs: false },
  labs: {
    hematocrit: "",
    glucose: "",
    hdl: "",
    ldl: "",
    hemoglobin: "",
    creatinine: "",
    partial: false,
  },
  doctor: { ecg: "", otoscope: "", clinicalNotes: "" },
  stamps: {},
});

let cleanupDir: string | null = null;
afterEach(() => {
  if (cleanupDir) {
    rmSync(cleanupDir, { recursive: true, force: true });
    cleanupDir = null;
  }
});

describe("Clinic LAN Hub", () => {
  it("enforces PIN login, server-side role stripping, 403 for non-doctors, and AES-256-GCM persistence", async () => {
    cleanupDir = mkdtempSync(join(tmpdir(), "telesphoros-hub-"));
    const stateFile = join(cleanupDir, "state.enc.json");
    const key = randomBytes(32);

    const server = createClinicHub({
      site: "Aquin Community Hospital",
      storageKey: key,
      stateFile,
      origins: "*",
      pinIterations: 1000,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const post = (path: string, body: unknown, token?: string) =>
        fetch(`${base}${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(body),
        });

      // 1. Initial setup: create Welcome, Nurse, Labs, and Doctor accounts
      const docRes = await post("/v1/staff", { name: "Dr. Marie", role: "doctor", pin: "9999" });
      expect(docRes.status).toBe(201);
      const docStaff = ((await docRes.json()) as { staff: { id: string } }).staff;

      // After a doctor exists, creating more staff requires doctor authentication
      const unauthStaff = await post("/v1/staff", { name: "Claire", role: "welcome", pin: "1111" });
      expect(unauthStaff.status).toBe(401);

      const docLogin = await post("/v1/auth/login", { staffId: docStaff.id, pin: "9999" });
      const docToken = ((await docLogin.json()) as { token: string }).token;

      const welStaff = (
        (await (
          await post("/v1/staff", { name: "Claire", role: "welcome", pin: "1111" }, docToken)
        ).json()) as { staff: { id: string } }
      ).staff;
      const labsStaff = (
        (await (
          await post("/v1/staff", { name: "Marc", role: "labs", pin: "3333" }, docToken)
        ).json()) as { staff: { id: string } }
      ).staff;

      // 2. Wrong PIN fails
      const badLogin = await post("/v1/auth/login", { staffId: welStaff.id, pin: "0000" });
      expect(badLogin.status).toBe(401);

      const welToken = (
        (await (await post("/v1/auth/login", { staffId: welStaff.id, pin: "1111" })).json()) as {
          token: string;
        }
      ).token;
      const labsToken = (
        (await (await post("/v1/auth/login", { staffId: labsStaff.id, pin: "3333" })).json()) as {
          token: string;
        }
      ).token;

      // 3. Welcome desk checks in a patient (cannot mark as recorded)
      const draft = makeDraft("AQ-0001");
      const forbiddenFinalize = await fetch(`${base}/v1/drafts/AQ-0001`, {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${welToken}` },
        body: JSON.stringify({ draft: { ...draft, stage: "recorded" } }),
      });
      expect(forbiddenFinalize.status).toBe(403);

      const createdRes = await fetch(`${base}/v1/drafts/AQ-0001`, {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${welToken}` },
        body: JSON.stringify({ draft }),
      });
      expect(createdRes.status).toBe(200);

      // 4. Labs enters glucose 184 and advances to doctor
      const labsUpdate = await fetch(`${base}/v1/drafts/AQ-0001`, {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${labsToken}` },
        body: JSON.stringify({
          draft: { ...draft, stage: "doctor", labs: { ...draft.labs, glucose: "184" } },
        }),
      });
      expect(labsUpdate.status).toBe(200);

      // 5. Welcome desk reading drafts gets ZERO lab data (stripped server-side!)
      const welList = (
        (await (
          await fetch(`${base}/v1/drafts`, { headers: { authorization: `Bearer ${welToken}` } })
        ).json()) as { drafts: HubVisitDraft[] }
      ).drafts;
      expect(welList[0]?.checkIn.localId).toBe("SYN-0042");
      expect(welList[0]?.labs.glucose).toBe("");

      // 6. Doctor reading drafts sees glucose 184 and both audit stamps
      const docList = (
        (await (
          await fetch(`${base}/v1/drafts`, { headers: { authorization: `Bearer ${docToken}` } })
        ).json()) as { drafts: HubVisitDraft[] }
      ).drafts;
      expect(docList[0]?.labs.glucose).toBe("184");
      expect(docList[0]?.stamps.welcome?.staffName).toBe("Claire");
      expect(docList[0]?.stamps.labs?.staffName).toBe("Marc");

      // 7. Encrypted file on disk contains no plaintext patient ID, field names, or staff names
      const onDisk = readFileSync(stateFile, "utf8");
      expect(onDisk).not.toContain("SYN-0042");
      expect(onDisk).not.toContain("glucose");
      expect(onDisk).not.toContain("Claire");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
