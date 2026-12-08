/**
 * Starts the local Clinic LAN Hub server for a multi-station hospital (doc/CLINIC_WORKFLOW.md).
 * Settings via environment variables:
 *   CLINIC_HUB_SITE       Site display name (default: "Aquin Community Hospital")
 *   CLINIC_HUB_PORT       TCP port (default: 8791)
 *   CLINIC_HUB_HOST       Bind address (default: 127.0.0.1)
 *   CLINIC_HUB_KEY        64-hex 32-byte AES-256-GCM key (generated on first run if omitted)
 *   CLINIC_HUB_STATE_FILE Path to encrypted state file (default: .clinic-hub-state.enc.json)
 *   CLINIC_HUB_ORIGINS    Comma-separated allowed browser origins (default: "*")
 */
import { randomBytes } from "node:crypto";
import { createClinicHub } from "./hub.js";

const site = process.env.CLINIC_HUB_SITE?.trim() || "Aquin Community Hospital";
const port = Number(process.env.CLINIC_HUB_PORT ?? "8791");
const host = process.env.CLINIC_HUB_HOST?.trim() || "127.0.0.1";
const keyHex = process.env.CLINIC_HUB_KEY?.trim() ?? "";
const storageKey = /^[0-9a-f]{64}$/i.test(keyHex) ? Buffer.from(keyHex, "hex") : randomBytes(32);
const stateFile = process.env.CLINIC_HUB_STATE_FILE?.trim() || ".clinic-hub-state.enc.json";
const rawOrigins = process.env.CLINIC_HUB_ORIGINS?.trim() || "*";
const origins =
  rawOrigins === "*"
    ? "*"
    : rawOrigins
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

const server = createClinicHub({ site, storageKey, stateFile, origins });
server.listen(port, host, () => {
  console.log(`Telesphoros Clinic LAN Hub (${site}) listening on http://${host}:${port}`);
});
