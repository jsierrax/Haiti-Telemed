import { describe, expect, it, vi } from "vitest";
import { createDraft } from "./drafts";
import { ClinicHubClient, ClinicHubError } from "./lanDraftStore";

const CARD = `tpc1.${"11".repeat(32)}.${"22".repeat(32)}`;

describe("ClinicHubClient (LanDraftStore)", () => {
  it("authenticates staff and sends bearer tokens for DraftStore operations", async () => {
    const draft = createDraft({
      id: "AQ-0001",
      patientCard: CARD,
      checkIn: {
        localId: "SYN-0001",
        age: "38",
        sex: "F",
        language: "ht",
        visitDate: "2026-12-08",
      },
    });
    if (!draft) throw new Error("expected draft");

    const calls: { url: string; method: string; auth: string | null }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      calls.push({ url, method, auth: headers.get("authorization") });
      if (url.endsWith("/v1/auth/login")) {
        return new Response(
          JSON.stringify({ token: "tok-123", staff: { id: "s1", name: "Jean", role: "welcome" } }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/drafts/AQ-0001") && method === "PUT") {
        return new Response(JSON.stringify({ drafts: [draft] }), { status: 200 });
      }
      if (url.endsWith("/v1/drafts") && method === "GET") {
        return new Response(JSON.stringify({ drafts: [draft] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
    });

    const client = new ClinicHubClient("http://127.0.0.1:8791/", fetchMock as typeof fetch);
    const session = await client.login("s1", "1234");
    expect(session.token).toBe("tok-123");

    const store = client.draftStore(session.token);
    expect(await store.save(draft)).toHaveLength(1);
    expect(await store.list()).toHaveLength(1);
    await expect(store.remove("AQ-0001")).rejects.toBeInstanceOf(ClinicHubError);

    expect(calls.map((c) => [c.method, c.auth])).toEqual([
      ["POST", null],
      ["PUT", "Bearer tok-123"],
      ["GET", "Bearer tok-123"],
      ["DELETE", "Bearer tok-123"],
    ]);
  });
});
