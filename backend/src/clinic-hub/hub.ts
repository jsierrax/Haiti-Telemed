/**
 * Local Clinic LAN Hub for multi-station hospitals (doc/CLINIC_WORKFLOW.md, "Phase 6").
 * Runs on the clinic's local hub machine alongside the local proof server:
 *
 *   GET  /v1/status           site name, staff count, draft count
 *   GET  /v1/staff            list of station staff (id, name, role; never PIN hashes)
 *   POST /v1/staff            create staff account (open for initial setup, then doctor only)
 *   POST /v1/auth/login       authenticate staff by id + PIN -> bearer session token
 *   POST /v1/auth/logout      invalidate bearer token
 *   GET  /v1/drafts           list drafts, stripped to what the caller's station role may view
 *   PUT  /v1/drafts/:id       create or update a draft, enforcing per-role edit permissions
 *   DELETE /v1/drafts/:id     remove a draft (doctor only)
 *
 * All drafts and staff records are encrypted at rest with AES-256-GCM under the clinic's storage
 * key. No personal health information ever leaves the clinic's local network.
 */
import {
  createCipheriv,
  createDecipheriv,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";

export const STATION_ROLES = ["welcome", "nurse", "triage", "labs", "doctor"] as const;
export type StationRole = (typeof STATION_ROLES)[number];

type DraftSection = "checkIn" | "constants" | "triage" | "labs" | "doctor";

export type HubVisitDraft = {
  readonly id: string;
  readonly patientCard: string;
  readonly patientRef: string;
  readonly encPub: string | null;
  readonly stage: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly checkIn: Record<string, string>;
  readonly constants: Record<string, string>;
  readonly triage: { priority: string; chiefComplaint: string; notes: string; skipLabs: boolean };
  readonly labs: Record<string, string | boolean>;
  readonly doctor: { ecg: string; otoscope: string; clinicalNotes: string };
  readonly stamps: Record<string, { staffName: string; role: StationRole; updatedAt: string }>;
  readonly commitmentHex?: string;
};

type StoredStaff = {
  readonly id: string;
  readonly name: string;
  readonly role: StationRole;
  readonly saltHex: string;
  readonly pinHashHex: string;
  readonly iterations: number;
};

type HubState = {
  staff: StoredStaff[];
  drafts: HubVisitDraft[];
};

export type ClinicHubOptions = {
  readonly site: string;
  /** 32-byte AES-256-GCM key used to encrypt the clinic's local state file. */
  readonly storageKey: Uint8Array;
  /** Path to the encrypted state file on disk; null for in-memory only (tests). */
  readonly stateFile: string | null;
  readonly origins: readonly string[] | "*";
  readonly pinIterations?: number;
};

const VIEW_PERMISSIONS: Record<StationRole, readonly DraftSection[]> = {
  welcome: ["checkIn"],
  nurse: ["checkIn", "constants"],
  triage: ["checkIn", "constants", "triage"],
  labs: ["checkIn", "triage", "labs"],
  doctor: ["checkIn", "constants", "triage", "labs", "doctor"],
};

const EDIT_PERMISSIONS: Record<StationRole, readonly DraftSection[]> = {
  welcome: ["checkIn"],
  nurse: ["constants"],
  triage: ["triage"],
  labs: ["labs"],
  doctor: ["doctor"],
};

const EMPTY_CONSTANTS = {
  heartRate: "",
  oxygen: "",
  respiratoryRate: "",
  systolic: "",
  diastolic: "",
  temperatureC: "",
  bmi: "",
};
const EMPTY_TRIAGE = { priority: "", chiefComplaint: "", notes: "", skipLabs: false };
const EMPTY_LABS = {
  hematocrit: "",
  glucose: "",
  hdl: "",
  ldl: "",
  hemoglobin: "",
  creatinine: "",
  partial: false,
};
const EMPTY_DOCTOR = { ecg: "", otoscope: "", clinicalNotes: "" };

const BODY_LIMIT = 512 << 10;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function hashPin(pin: string, salt: Buffer, iterations: number): Buffer {
  return pbkdf2Sync(pin.trim(), salt, iterations, 32, "sha256");
}

function sealState(state: HubState, key: Uint8Array): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plain = Buffer.from(JSON.stringify(state), "utf8");
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString("hex"),
    tag: tag.toString("hex"),
    data: encrypted.toString("hex"),
  });
}

function unsealState(raw: string, key: Uint8Array): HubState {
  const env = JSON.parse(raw) as { iv: string; tag: string; data: string };
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(env.iv, "hex"));
  decipher.setAuthTag(Buffer.from(env.tag, "hex"));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(env.data, "hex")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plain) as HubState;
}

function stripDraftForRole(draft: HubVisitDraft, role: StationRole): HubVisitDraft {
  const canView = (s: DraftSection) => VIEW_PERMISSIONS[role].includes(s);
  return {
    ...draft,
    constants: canView("constants") ? draft.constants : { ...EMPTY_CONSTANTS },
    triage: canView("triage")
      ? role === "labs"
        ? { ...EMPTY_TRIAGE, priority: draft.triage.priority, skipLabs: draft.triage.skipLabs }
        : draft.triage
      : { ...EMPTY_TRIAGE },
    labs: canView("labs") ? draft.labs : { ...EMPTY_LABS },
    doctor: canView("doctor") ? draft.doctor : { ...EMPTY_DOCTOR },
  };
}

/** Merges only the section `role` is permitted to edit into `existing` (prevents privilege escalation). */
function mergeDraftForRole(
  existing: HubVisitDraft | undefined,
  incoming: HubVisitDraft,
  staff: StoredStaff,
): HubVisitDraft {
  const role = staff.role;
  const now = new Date().toISOString();
  const stamp = { staffName: staff.name, role, updatedAt: now };

  if (!existing) {
    if (role !== "welcome" && role !== "doctor") {
      throw new HttpError(403, `${role} cannot create a new check-in draft`);
    }
    if (incoming.stage === "recorded" && role !== "doctor") {
      throw new HttpError(403, "only a doctor can finalize a recorded visit");
    }
    return {
      ...incoming,
      constants: role === "doctor" ? incoming.constants : { ...EMPTY_CONSTANTS },
      triage: role === "doctor" ? incoming.triage : { ...EMPTY_TRIAGE },
      labs: role === "doctor" ? incoming.labs : { ...EMPTY_LABS },
      doctor: role === "doctor" ? incoming.doctor : { ...EMPTY_DOCTOR },
      updatedAt: now,
      stamps: { ...incoming.stamps, [role]: stamp },
    };
  }

  if (incoming.stage === "recorded" && role !== "doctor") {
    throw new HttpError(403, "only a doctor can finalize a recorded visit");
  }

  const canEdit = (s: DraftSection) => EDIT_PERMISSIONS[role].includes(s);
  return {
    ...existing,
    stage: incoming.stage,
    updatedAt: now,
    checkIn: canEdit("checkIn") ? incoming.checkIn : existing.checkIn,
    constants: canEdit("constants") ? incoming.constants : existing.constants,
    triage: canEdit("triage") ? incoming.triage : existing.triage,
    labs: canEdit("labs") ? incoming.labs : existing.labs,
    doctor: canEdit("doctor") ? incoming.doctor : existing.doctor,
    stamps: { ...existing.stamps, [role]: stamp },
    ...(role === "doctor" && incoming.commitmentHex
      ? { commitmentHex: incoming.commitmentHex }
      : existing.commitmentHex
        ? { commitmentHex: existing.commitmentHex }
        : {}),
  };
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > BODY_LIMIT) throw new HttpError(413, "request body too large");
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  } catch {}
  throw new HttpError(400, "invalid JSON body");
}

function sendJson(res: ServerResponse, status: number, body: unknown, originHeader?: string): void {
  const headers: Record<string, string> = { "content-type": "application/json; charset=utf-8" };
  if (originHeader) {
    headers["access-control-allow-origin"] = originHeader;
    headers["access-control-allow-headers"] = "content-type, authorization";
    headers["access-control-allow-methods"] = "GET, POST, PUT, DELETE, OPTIONS";
    headers.vary = "origin";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

export function createClinicHub(options: ClinicHubOptions): Server {
  if (options.storageKey.length !== 32) {
    throw new Error("storageKey must be 32 bytes");
  }
  const pinIterations = options.pinIterations ?? 100_000;
  let state: HubState = { staff: [], drafts: [] };
  if (options.stateFile && existsSync(options.stateFile)) {
    state = unsealState(readFileSync(options.stateFile, "utf8"), options.storageKey);
  }
  const sessions = new Map<string, string>(); // token -> staffId

  const persist = () => {
    if (!options.stateFile) return;
    mkdirSync(dirname(options.stateFile), { recursive: true });
    writeFileSync(options.stateFile, sealState(state, options.storageKey), { mode: 0o600 });
  };

  const allowedOrigin = (req: IncomingMessage): string | undefined => {
    const origin = req.headers.origin;
    if (!origin) return undefined;
    if (options.origins === "*") return "*";
    return options.origins.includes(origin) ? origin : undefined;
  };

  const requireAuth = (req: IncomingMessage): StoredStaff => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const staffId = token ? sessions.get(token) : undefined;
    const staff = staffId ? state.staff.find((s) => s.id === staffId) : undefined;
    if (!staff) throw new HttpError(401, "station login required");
    return staff;
  };

  return createServer((req, res) => {
    const origin = allowedOrigin(req);
    if (req.method === "OPTIONS") {
      sendJson(res, 204, {}, origin);
      return;
    }

    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      const method = req.method ?? "GET";

      if (method === "GET" && path === "/v1/status") {
        sendJson(
          res,
          200,
          { site: options.site, staffCount: state.staff.length, draftCount: state.drafts.length },
          origin,
        );
        return;
      }

      if (method === "GET" && path === "/v1/staff") {
        sendJson(
          res,
          200,
          { staff: state.staff.map(({ id, name, role }) => ({ id, name, role })) },
          origin,
        );
        return;
      }

      if (method === "POST" && path === "/v1/staff") {
        // Once at least one doctor exists, adding further staff requires doctor authentication.
        if (state.staff.some((s) => s.role === "doctor")) {
          const caller = requireAuth(req);
          if (caller.role !== "doctor") {
            throw new HttpError(403, "only a doctor can create staff accounts");
          }
        }
        const body = await readJson(req);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const role = typeof body.role === "string" ? body.role : "";
        const pin = typeof body.pin === "string" ? body.pin.trim() : "";
        if (!name || name.length > 60) throw new HttpError(400, "invalid staff name");
        if (!(STATION_ROLES as readonly string[]).includes(role)) {
          throw new HttpError(400, "invalid station role");
        }
        if (pin.length < 4) throw new HttpError(400, "PIN must be at least 4 characters");
        const salt = randomBytes(16);
        const hash = hashPin(pin, salt, pinIterations);
        const member: StoredStaff = {
          id: randomBytes(8).toString("hex"),
          name,
          role: role as StationRole,
          saltHex: salt.toString("hex"),
          pinHashHex: hash.toString("hex"),
          iterations: pinIterations,
        };
        state.staff.push(member);
        persist();
        sendJson(
          res,
          201,
          { staff: { id: member.id, name: member.name, role: member.role } },
          origin,
        );
        return;
      }

      if (method === "POST" && path === "/v1/auth/login") {
        const body = await readJson(req);
        const staffId = typeof body.staffId === "string" ? body.staffId : "";
        const pin = typeof body.pin === "string" ? body.pin : "";
        const member = state.staff.find((s) => s.id === staffId);
        if (!member) throw new HttpError(401, "invalid credentials");
        const expected = Buffer.from(member.pinHashHex, "hex");
        const actual = hashPin(pin, Buffer.from(member.saltHex, "hex"), member.iterations);
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
          throw new HttpError(401, "invalid credentials");
        }
        const token = randomBytes(24).toString("hex");
        sessions.set(token, member.id);
        sendJson(
          res,
          200,
          { token, staff: { id: member.id, name: member.name, role: member.role } },
          origin,
        );
        return;
      }

      if (method === "POST" && path === "/v1/auth/logout") {
        const header = req.headers.authorization ?? "";
        if (header.startsWith("Bearer ")) sessions.delete(header.slice(7).trim());
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      if (method === "GET" && path === "/v1/drafts") {
        const caller = requireAuth(req);
        sendJson(
          res,
          200,
          { drafts: state.drafts.map((d) => stripDraftForRole(d, caller.role)) },
          origin,
        );
        return;
      }

      const draftMatch = path.match(/^\/v1\/drafts\/([^/]+)$/);
      if (draftMatch?.[1]) {
        const id = decodeURIComponent(draftMatch[1]);
        const caller = requireAuth(req);
        if (method === "PUT") {
          const body = await readJson(req);
          const incoming = body.draft as HubVisitDraft | undefined;
          if (!incoming || typeof incoming !== "object" || incoming.id !== id) {
            throw new HttpError(400, "missing or mismatched draft");
          }
          const idx = state.drafts.findIndex((d) => d.id === id);
          const merged = mergeDraftForRole(
            idx >= 0 ? state.drafts[idx] : undefined,
            incoming,
            caller,
          );
          if (idx >= 0) state.drafts[idx] = merged;
          else state.drafts.push(merged);
          persist();
          sendJson(
            res,
            200,
            { drafts: state.drafts.map((d) => stripDraftForRole(d, caller.role)) },
            origin,
          );
          return;
        }
        if (method === "DELETE") {
          if (caller.role !== "doctor") {
            throw new HttpError(403, "only a doctor can remove drafts");
          }
          state.drafts = state.drafts.filter((d) => d.id !== id);
          persist();
          sendJson(
            res,
            200,
            { drafts: state.drafts.map((d) => stripDraftForRole(d, caller.role)) },
            origin,
          );
          return;
        }
      }

      throw new HttpError(404, "not found");
    })().catch((err: unknown) => {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message }, origin);
      } else {
        sendJson(res, 500, { error: "internal error" }, origin);
      }
    });
  });
}
