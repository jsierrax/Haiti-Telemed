/*
  A patient's backup in their own Google Drive, in the app's hidden folder (appDataFolder): only
  this app can see the files there, and this app can see nothing else in the Drive. Everything runs
  in the page; nothing passes through HRDF's servers, and no Google script is loaded.

  Signing in: Google's OAuth 2.0 for browser apps, with the drive.appdata scope only. A popup opens
  Google's sign-in, which sends the patient back to /oauth/google/ on this site with a short-lived
  access token in the URL's fragment (never sent to a server). That page hands the token to this
  one over a BroadcastChannel: the page's Cross-Origin-Opener-Policy cuts the popup from its
  opener once it has been to Google, so window.opener can't be used. The token stays in memory,
  is used for one save or restore, and is then revoked.

  Google's console must list this site as an authorized JavaScript origin and
  <site>/oauth/google/ as an authorized redirect URI of the client (VITE_GOOGLE_CLIENT_ID).
*/
import type { BackupEntry, BackupStore } from "./store";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
/** The channel /oauth/google/ (prod/public/oauth/google/google.js) answers on. */
export const OAUTH_CHANNEL = "telesphoros-google-oauth";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

export type GoogleDriveProblem =
  /** The browser blocked the sign-in window. */
  | "popup"
  /** The patient declined, or Google refused the sign-in. */
  | "denied"
  /** Signed in, but without access to the app's Drive folder (the box was unticked). */
  | "scope"
  /** No answer from the sign-in window in time, or it was closed. */
  | "timeout"
  | "cancelled"
  /** Drive answered with an error. */
  | "http";

export class GoogleDriveError extends Error {
  constructor(
    readonly problem: GoogleDriveProblem,
    readonly detail = "",
  ) {
    super(detail ? `${problem}: ${detail}` : problem);
    this.name = "GoogleDriveError";
  }
}

export type GoogleToken = { readonly accessToken: string; readonly expiresAt: number };

/** What /oauth/google/ posts on the channel: the fragment Google sent it back with. */
type OAuthAnswer = {
  state?: string | null;
  accessToken?: string | null;
  expiresIn?: string | null;
  scope?: string | null;
  error?: string | null;
};

type Channel = {
  onmessage: ((e: { data: unknown }) => void) | null;
  close(): void;
};

export type SignInOptions = {
  /** This site's origin: the redirect URI is <origin>/oauth/google/. */
  origin?: string;
  open?: (url: string) => unknown;
  channel?: (name: string) => Channel;
  random?: () => string;
  now?: () => number;
  /** How long to wait for the patient to sign in (default 5 minutes). */
  timeoutMs?: number;
  signal?: AbortSignal;
};

export const redirectUri = (origin: string) => `${origin.replace(/\/$/, "")}/oauth/google/`;

const randomState = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

/**
 * Asks Google for access to the app's Drive folder. Call it straight from a click, before any
 * await: the popup is opened at once, as browsers block one opened later.
 */
export function googleSignIn(clientId: string, o: SignInOptions = {}): Promise<GoogleToken> {
  const origin = o.origin ?? location.origin;
  const state = (o.random ?? randomState)();
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(origin),
    response_type: "token",
    scope: DRIVE_SCOPE,
    state,
    include_granted_scopes: "false",
    prompt: "select_account",
  }).toString();
  const open =
    o.open ?? ((u: string) => window.open(u, "telesphoros-google", "popup,width=500,height=650"));
  // Listening first, so an answer can't arrive before anyone hears it.
  const channel = (o.channel ?? ((n: string) => new BroadcastChannel(n) as Channel))(OAUTH_CHANNEL);
  if (!open(url.href)) {
    channel.close();
    return Promise.reject(new GoogleDriveError("popup"));
  }
  return new Promise((resolve, reject) => {
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
      channel.onmessage = null;
      channel.close();
      fn();
    };
    const onAbort = () => finish(() => reject(new GoogleDriveError("cancelled")));
    const timer = setTimeout(
      () => finish(() => reject(new GoogleDriveError("timeout"))),
      o.timeoutMs ?? 5 * 60_000,
    );
    o.signal?.addEventListener("abort", onAbort);
    channel.onmessage = (e) => {
      const m = e.data as OAuthAnswer | null;
      // Another sign-in's answer (another tab, an older attempt): not ours.
      if (!m || typeof m !== "object" || m.state !== state) return;
      if (m.error || !m.accessToken) {
        return finish(() => reject(new GoogleDriveError("denied", m.error ?? "")));
      }
      if (!(m.scope ?? "").split(" ").includes(DRIVE_SCOPE)) {
        const token = m.accessToken;
        void revokeGoogleToken(token);
        return finish(() => reject(new GoogleDriveError("scope")));
      }
      const seconds = Number(m.expiresIn);
      const accessToken = m.accessToken;
      finish(() =>
        resolve({
          accessToken,
          expiresAt: (o.now ?? Date.now)() + (Number.isFinite(seconds) ? seconds : 3600) * 1000,
        }),
      );
    };
  });
}

/** Ends the access Google gave, once the save or restore is done. Failures are ignored. */
export async function revokeGoogleToken(token: string, fetchFn: typeof fetch = fetch) {
  try {
    await fetchFn(REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch {
    // The token expires within the hour anyway.
  }
}

type DriveFile = { id: string; name: string; modifiedTime: string; size?: string };
const FIELDS = "id,name,modifiedTime,size";
const entryOf = (f: DriveFile): BackupEntry => ({
  id: f.id,
  name: f.name,
  modified: f.modifiedTime,
  size: Number(f.size ?? 0),
});

/** The app's folder in the patient's Google Drive, through Drive's REST API (v3). */
export class GoogleDriveStore implements BackupStore {
  constructor(
    private readonly token: string,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.fetchFn(url, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        Authorization: `Bearer ${this.token}`,
      },
    });
    if (!res.ok) throw new GoogleDriveError("http", String(res.status));
    return res;
  }

  async save(name: string, text: string): Promise<BackupEntry> {
    const boundary = `telesphoros-${randomState()}`;
    const metadata = JSON.stringify({
      name,
      parents: ["appDataFolder"],
      mimeType: "application/json",
    });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
    const res = await this.call(`${UPLOAD_URL}?uploadType=multipart&fields=${FIELDS}`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
    return entryOf((await res.json()) as DriveFile);
  }

  async list(prefix = ""): Promise<BackupEntry[]> {
    const q = new URLSearchParams({
      spaces: "appDataFolder",
      fields: `files(${FIELDS})`,
      orderBy: "modifiedTime desc",
      pageSize: "100",
    });
    const res = await this.call(`${FILES_URL}?${q}`);
    const { files = [] } = (await res.json()) as { files?: DriveFile[] };
    return files.filter((f) => f.name.startsWith(prefix)).map(entryOf);
  }

  async load(id: string): Promise<string> {
    const res = await this.call(`${FILES_URL}/${encodeURIComponent(id)}?alt=media`);
    return res.text();
  }

  async remove(id: string): Promise<void> {
    await this.call(`${FILES_URL}/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
}
