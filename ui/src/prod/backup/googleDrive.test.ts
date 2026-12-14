import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DRIVE_SCOPE,
  GoogleDriveError,
  GoogleDriveStore,
  googleSignIn,
  OAUTH_CHANNEL,
  redirectUri,
  revokeGoogleToken,
} from "./googleDrive";

const CLIENT = "123-abc.apps.googleusercontent.com";

/** A stand-in for the sign-in window and the channel /oauth/google/ answers on. */
function harness({ opens = true } = {}) {
  const opened: string[] = [];
  const channel = {
    name: "",
    closed: false,
    onmessage: null as ((e: { data: unknown }) => void) | null,
    close() {
      this.closed = true;
    },
  };
  const options = {
    origin: "https://telesphoros.example",
    open: (url: string) => {
      opened.push(url);
      return opens ? {} : null;
    },
    channel: (name: string) => {
      channel.name = name;
      return channel;
    },
    random: () => "state-1",
    now: () => 1_000,
  };
  const answer = (data: unknown) => channel.onmessage?.({ data });
  return { opened, channel, options, answer };
}

afterEach(() => vi.useRealTimers());

describe("Google sign-in", () => {
  it("opens Google's sign-in for the app's folder only, and takes the token answered for it", async () => {
    const h = harness();
    const signedIn = googleSignIn(CLIENT, h.options);
    const url = new URL(h.opened[0] ?? "");
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT,
      redirect_uri: "https://telesphoros.example/oauth/google/",
      response_type: "token",
      scope: DRIVE_SCOPE,
      state: "state-1",
    });
    expect(h.channel.name).toBe(OAUTH_CHANNEL);
    h.answer({ state: "someone else's", accessToken: "wrong" });
    h.answer(null);
    h.answer({ state: "state-1", accessToken: "tok", expiresIn: "3599", scope: DRIVE_SCOPE });
    await expect(signedIn).resolves.toEqual({ accessToken: "tok", expiresAt: 1_000 + 3_599_000 });
    expect(h.channel.closed).toBe(true);
  });

  it("says so when the browser blocks the window", async () => {
    const h = harness({ opens: false });
    await expect(googleSignIn(CLIENT, h.options)).rejects.toMatchObject({ problem: "popup" });
    expect(h.channel.closed).toBe(true);
  });

  it("refuses a declined sign-in, and a token without the folder's scope (revoking it)", async () => {
    const h = harness();
    const declined = googleSignIn(CLIENT, h.options);
    h.answer({ state: "state-1", error: "access_denied" });
    await expect(declined).rejects.toMatchObject({ problem: "denied", detail: "access_denied" });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(""));
    const h2 = harness();
    const narrow = googleSignIn(CLIENT, h2.options);
    h2.answer({ state: "state-1", accessToken: "tok", scope: "openid" });
    await expect(narrow).rejects.toMatchObject({ problem: "scope" });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://oauth2.googleapis.com/revoke",
      expect.objectContaining({ method: "POST", body: "token=tok" }),
    );
    fetchSpy.mockRestore();
  });

  it("gives up after the timeout, and when cancelled", async () => {
    vi.useFakeTimers();
    const h = harness();
    const slow = googleSignIn(CLIENT, { ...h.options, timeoutMs: 1000 });
    vi.advanceTimersByTime(1000);
    await expect(slow).rejects.toBeInstanceOf(GoogleDriveError);
    await expect(slow).rejects.toMatchObject({ problem: "timeout" });

    const stop = new AbortController();
    const h2 = harness();
    const cancelled = googleSignIn(CLIENT, { ...h2.options, signal: stop.signal });
    stop.abort();
    await expect(cancelled).rejects.toMatchObject({ problem: "cancelled" });
    expect(h2.channel.closed).toBe(true);
  });

  it("names the redirect page the same with or without a trailing slash", () => {
    expect(redirectUri("https://a.example/")).toBe("https://a.example/oauth/google/");
    expect(redirectUri("https://a.example")).toBe("https://a.example/oauth/google/");
  });

  it("ignores a failed revocation", async () => {
    const failing = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(revokeGoogleToken("tok", failing)).resolves.toBeUndefined();
  });
});

describe("Google Drive store", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("saves a backup in the app's folder, with the token, as one multipart upload", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        json({ id: "f1", name: "n.json", modifiedTime: "2026-11-27T16:00:00Z", size: "42" }),
      );
    const entry = await new GoogleDriveStore("tok", fetchFn).save("n.json", '{"a":1}');
    expect(entry).toEqual({ id: "f1", name: "n.json", modified: "2026-11-27T16:00:00Z", size: 42 });
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(
      /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?uploadType=multipart/,
    );
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok");
    const boundary = headers["Content-Type"]?.match(/boundary=(.+)$/)?.[1];
    expect(boundary).toBeTruthy();
    const body = String(init.body);
    expect(body).toContain('"parents":["appDataFolder"]');
    expect(body).toContain('{"a":1}');
    expect(body.endsWith(`--${boundary}--`)).toBe(true);
  });

  it("lists only the app folder's backups with the prefix, and loads and deletes by ID", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          files: [
            {
              id: "1",
              name: "telesphoros-patient-backup-2026-11-27.json",
              modifiedTime: "b",
              size: "9",
            },
            { id: "2", name: "something-else.json", modifiedTime: "a" },
          ],
        }),
      )
      .mockResolvedValueOnce(new Response("the backup's text"))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const store = new GoogleDriveStore("tok", fetchFn);
    expect(await store.list("telesphoros-patient-backup-")).toEqual([
      { id: "1", name: "telesphoros-patient-backup-2026-11-27.json", modified: "b", size: 9 },
    ]);
    const listUrl = new URL(fetchFn.mock.calls[0]?.[0] as string);
    expect(listUrl.searchParams.get("spaces")).toBe("appDataFolder");
    expect(await store.load("a/b")).toBe("the backup's text");
    expect(fetchFn.mock.calls[1]?.[0]).toBe(
      "https://www.googleapis.com/drive/v3/files/a%2Fb?alt=media",
    );
    await store.remove("1");
    expect(fetchFn.mock.calls[2]?.[1]).toMatchObject({ method: "DELETE" });
  });

  it("reports Drive's errors with their status", async () => {
    const fetchFn = vi.fn().mockResolvedValue(json({ error: {} }, 401));
    await expect(new GoogleDriveStore("tok", fetchFn).list()).rejects.toMatchObject({
      problem: "http",
      detail: "401",
    });
  });
});
