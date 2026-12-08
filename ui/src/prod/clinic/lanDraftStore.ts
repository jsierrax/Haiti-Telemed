/*
  Clinic LAN Hub client implementing `DraftStore` (doc/CLINIC_WORKFLOW.md, "Phase 6").
  Talks to `backend/src/clinic-hub/` over the clinic's local Wi-Fi/LAN so Welcome Desk, Nurse,
  Triage, Labs and Doctor tablets share encrypted drafts with server-side role enforcement.
*/
import type { DraftStore, StationRole, VisitDraft } from "./drafts";

export type HubStaffSummary = {
  readonly id: string;
  readonly name: string;
  readonly role: StationRole;
};

export type HubSession = {
  readonly token: string;
  readonly staff: HubStaffSummary;
};

export type HubStatus = {
  readonly site: string;
  readonly staffCount: number;
  readonly draftCount: number;
};

export class ClinicHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ClinicHubError";
  }
}

export class ClinicHubClient {
  private readonly base: string;
  private readonly fetchFn: typeof fetch;

  constructor(baseUrl: string, fetchFn: typeof fetch = fetch) {
    this.base = baseUrl.replace(/\/$/, "");
    this.fetchFn = fetchFn;
  }

  private async request<T>(
    path: string,
    options: { method?: string; body?: unknown; token?: string | null } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    const res = await this.fetchFn(`${this.base}${path}`, {
      method: options.method ?? "GET",
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      throw new ClinicHubError(
        res.status,
        typeof parsed.error === "string" ? parsed.error : `HTTP ${res.status}`,
      );
    }
    return parsed as T;
  }

  status(): Promise<HubStatus> {
    return this.request<HubStatus>("/v1/status");
  }

  staffList(): Promise<{ staff: HubStaffSummary[] }> {
    return this.request<{ staff: HubStaffSummary[] }>("/v1/staff");
  }

  createStaff(
    params: { name: string; role: StationRole; pin: string },
    token?: string | null,
  ): Promise<{ staff: HubStaffSummary }> {
    return this.request<{ staff: HubStaffSummary }>("/v1/staff", {
      method: "POST",
      body: params,
      token: token ?? null,
    });
  }

  login(staffId: string, pin: string): Promise<HubSession> {
    return this.request<HubSession>("/v1/auth/login", {
      method: "POST",
      body: { staffId, pin },
    });
  }

  async logout(token: string): Promise<void> {
    await this.request("/v1/auth/logout", { method: "POST", token });
  }

  draftStore(token: string): DraftStore {
    return {
      list: async () => {
        const res = await this.request<{ drafts: VisitDraft[] }>("/v1/drafts", { token });
        return res.drafts;
      },
      save: async (draft: VisitDraft) => {
        const res = await this.request<{ drafts: VisitDraft[] }>(
          `/v1/drafts/${encodeURIComponent(draft.id)}`,
          { method: "PUT", body: { draft }, token },
        );
        return res.drafts;
      },
      remove: async (id: string) => {
        const res = await this.request<{ drafts: VisitDraft[] }>(
          `/v1/drafts/${encodeURIComponent(id)}`,
          { method: "DELETE", token },
        );
        return res.drafts;
      },
    };
  }
}
