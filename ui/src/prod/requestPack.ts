/*
  Welcome-desk Researcher Request Pack (doc/CLINIC_WORKFLOW.md, "Phase 4").
  A researcher exports a batch of pre-opened single-use request codes (`tsr1.<study>.<secret>`)
  without ever including their researcher secret; the clinic's welcome desk imports the pack and
  dispenses one unused QR code per patient.
*/
import { parseRequestCode } from "../lib/requestCode";

const TYPE = "telesphoros-request-pack";
const FORMAT = 1;
const HEX64 = /^[0-9a-f]{64}$/;

export type RequestPack = {
  readonly type: typeof TYPE;
  readonly format: typeof FORMAT;
  readonly study: string;
  readonly studyName: string;
  readonly createdAt: string;
  readonly codes: readonly string[];
};

export type StoredDispenserPack = {
  readonly id: string;
  readonly study: string;
  readonly studyName: string;
  readonly importedAt: string;
  readonly codes: readonly string[];
  /** Codes explicitly marked as handed out by the welcome desk ("Next patient"). */
  readonly dispensed: readonly string[];
};

export const DISPENSER_VAULT_KEY = "clinic/requestPacks";

/** Builds a validated Request Pack containing only normalized `tsr1.<study>.<secret>` codes. */
export function makeRequestPack(params: {
  study: string;
  studyName: string;
  codes: readonly string[];
  now?: string;
}): RequestPack {
  const study = params.study.trim().toLowerCase();
  if (!HEX64.test(study)) throw new Error("invalid study id");
  const unique = new Set<string>();
  for (const raw of params.codes) {
    const parsed = parseRequestCode(raw);
    if (parsed && parsed.study === study) {
      unique.add(`tsr1.${parsed.study}.${parsed.requestSecret}`);
    }
  }
  return {
    type: TYPE,
    format: FORMAT,
    study,
    studyName: params.studyName.trim() || study.slice(0, 12),
    createdAt: params.now ?? new Date().toISOString(),
    codes: [...unique],
  };
}

/** Parses and validates a Request Pack JSON file. Returns null if malformed or empty. */
export function parseRequestPack(text: string): RequestPack | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.type !== TYPE || obj.format !== FORMAT) return null;
  if (typeof obj.study !== "string" || !HEX64.test(obj.study.toLowerCase())) return null;
  if (typeof obj.studyName !== "string" || obj.studyName.trim() === "") return null;
  if (!Array.isArray(obj.codes)) return null;
  const study = obj.study.toLowerCase();
  const validCodes: string[] = [];
  const seen = new Set<string>();
  for (const item of obj.codes) {
    if (typeof item !== "string") return null;
    const req = parseRequestCode(item);
    if (!req || req.study !== study) return null;
    const normalized = `tsr1.${req.study}.${req.requestSecret}`;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      validCodes.push(normalized);
    }
  }
  if (validCodes.length === 0) return null;
  return {
    type: TYPE,
    format: FORMAT,
    study,
    studyName: obj.studyName.trim(),
    createdAt: typeof obj.createdAt === "string" ? obj.createdAt : new Date().toISOString(),
    codes: validCodes,
  };
}

/**
 * Picks the next unused request code from `pack`, skipping codes already marked dispensed or
 * already answered on the public ledger.
 */
export function nextAvailableCode(
  pack: StoredDispenserPack,
  answeredCodes: ReadonlySet<string> = new Set(),
): { code: string | null; remaining: number } {
  const spent = new Set(pack.dispensed);
  const available = pack.codes.filter((c) => !spent.has(c) && !answeredCodes.has(c));
  return { code: available[0] ?? null, remaining: available.length };
}
