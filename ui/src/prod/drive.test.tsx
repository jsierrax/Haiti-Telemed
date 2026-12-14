import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/lang";
import { BackupConfigProvider } from "./backup/config";
import { DRIVE_SCOPE, OAUTH_CHANNEL } from "./backup/googleDrive";
import RoleGate, { VaultBar } from "./components/RoleGate";
import { destroyRole, unlockedVault } from "./store";
import { freshVaults } from "./testVaults";
import type { Role } from "./vault";

const CLIENT = "123-abc.apps.googleusercontent.com";

/**
 * A stand-in for Google: the sign-in window answers on the channel as /oauth/google/ would, and
 * Drive keeps the app folder's files in memory.
 */
function fakeGoogle({ scope = DRIVE_SCOPE } = {}) {
  const files = new Map<string, { name: string; text: string; modifiedTime: string }>();
  const revoked: string[] = [];
  const signIns: URL[] = [];
  vi.spyOn(window, "open").mockImplementation((url) => {
    const u = new URL(String(url));
    signIns.push(u);
    setTimeout(() => {
      const channel = new BroadcastChannel(OAUTH_CHANNEL);
      channel.postMessage({
        state: u.searchParams.get("state"),
        accessToken: `token-${signIns.length}`,
        expiresIn: "3599",
        scope,
      });
      channel.close();
    }, 0);
    return {} as Window;
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.href === "https://oauth2.googleapis.com/revoke") {
      revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? "");
      return new Response("");
    }
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";
    if (!auth.startsWith("Bearer token-")) return new Response("", { status: 401 });
    if (url.pathname === "/upload/drive/v3/files" && init?.method === "POST") {
      const parts = String(init.body).split(/--telesphoros-[0-9a-f]+/);
      const meta = JSON.parse(parts[1]?.split("\r\n\r\n")[1] ?? "{}") as { name: string };
      const text = (parts[2]?.split("\r\n\r\n")[1] ?? "").replace(/\r\n$/, "");
      const id = `file-${files.size + 1}`;
      const modifiedTime = `2026-11-27T16:0${files.size}:00.000Z`;
      files.set(id, { name: meta.name, text, modifiedTime });
      return Response.json({ id, name: meta.name, modifiedTime, size: String(text.length) });
    }
    if (url.pathname === "/drive/v3/files") {
      const list = [...files].map(([id, f]) => ({
        id,
        name: f.name,
        modifiedTime: f.modifiedTime,
      }));
      return Response.json({ files: list.reverse() });
    }
    const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    const file = files.get(id);
    if (!file) return new Response("", { status: 404 });
    return new Response(file.text);
  });
  return { files, revoked, signIns };
}

const page = (role: Role, googleClientId: string | null = CLIENT) =>
  render(
    <BackupConfigProvider value={{ googleClientId }}>
      <RoleGate role={role} title={role}>
        <p>{role}'s page</p>
      </RoleGate>
      <VaultBar role={role} />
    </BackupConfigProvider>,
  );

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function makePatientVault() {
  await screen.findByRole("heading", { name: "A passphrase for this vault" });
  type("Passphrase", "patient passphrase");
  type("The passphrase again", "patient passphrase");
  fireEvent.click(screen.getByRole("button", { name: "Create the vault" }));
  await screen.findByText("patient's page");
  await unlockedVault("patient")?.put("patient/secret", "the patient's secret");
}

beforeEach(async () => {
  setLang("en");
  await freshVaults(false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the patient's backup in their Google Drive", () => {
  it("saves the encrypted backup in the app's Drive folder, then restores it in an empty browser", async () => {
    const google = fakeGoogle();
    page("patient");
    await makePatientVault();

    fireEvent.click(screen.getByRole("button", { name: "Back up" }));
    expect(screen.getByLabelText("Dropbox: not available yet")).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("OneDrive: not available yet")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByLabelText("My Google Drive"));
    type("Passphrase", "backup passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Save to Google Drive" }));
    expect(
      (await screen.findByText("Backup saved in your Google Drive.")).getAttribute("role"),
    ).toBe("status");
    expect(google.signIns[0]?.searchParams.get("scope")).toBe(DRIVE_SCOPE);
    const [saved] = [...google.files.values()];
    expect(saved?.name).toMatch(/^telesphoros-patient-backup-\d{4}-\d{2}-\d{2}\.json$/);
    // Only ciphertext reaches Google: neither the secret nor the passphrase.
    expect(saved?.text).toContain('"type": "telesphoros-vault-backup"');
    expect(saved?.text).not.toContain("the patient's secret");
    expect(saved?.text).not.toContain("backup passphrase");
    await waitFor(() => expect(google.revoked).toEqual(["token-1"]));

    // Another browser: no vault yet.
    await destroyRole("patient");
    await screen.findByRole("heading", { name: "Restore from Google Drive" });
    fireEvent.click(screen.getByRole("button", { name: "Find my backups in Google Drive" }));
    await screen.findByLabelText("Backup");
    const drivePass = (value: string) =>
      fireEvent.change(document.getElementById("drive-backup-pass") as HTMLElement, {
        target: { value },
      });
    drivePass("wrong passphrase");
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" }).at(-1) as HTMLElement);
    expect((await screen.findByRole("alert")).textContent).toBe("That passphrase doesn't open it.");
    drivePass("backup passphrase");
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" }).at(-1) as HTMLElement);
    await screen.findByText("patient's page");
    expect(await unlockedVault("patient")?.get("patient/secret")).toBe("the patient's secret");
    await waitFor(() => expect(google.revoked).toEqual(["token-1", "token-2"]));
  });

  it("says when access to the app's folder wasn't given, and saves nothing", async () => {
    const google = fakeGoogle({ scope: "openid email" });
    page("patient");
    await makePatientVault();
    fireEvent.click(screen.getByRole("button", { name: "Back up" }));
    fireEvent.click(screen.getByLabelText("My Google Drive"));
    type("Passphrase", "backup passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Save to Google Drive" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Access to the app's folder/);
    expect(google.files.size).toBe(0);
    expect(google.revoked).toEqual(["token-1"]);
  });

  it("checks the passphrase before opening Google's window", async () => {
    const google = fakeGoogle();
    page("patient");
    await makePatientVault();
    fireEvent.click(screen.getByRole("button", { name: "Back up" }));
    fireEvent.click(screen.getByLabelText("My Google Drive"));
    type("Passphrase", "short");
    fireEvent.click(screen.getByRole("button", { name: "Save to Google Drive" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "The passphrase needs at least 8 characters.",
    );
    expect(google.signIns).toHaveLength(0);
  });

  it("isn't offered without a client ID, nor for the other roles", async () => {
    page("patient", null);
    await screen.findByRole("heading", { name: "A passphrase for this vault" });
    expect(screen.queryByRole("heading", { name: "Restore from Google Drive" })).toBeNull();
    cleanup();
    page("clinic");
    await screen.findByRole("heading", { name: "A passphrase for this vault" });
    expect(screen.queryByRole("heading", { name: "Restore from Google Drive" })).toBeNull();
    type("Passphrase", "clinic passphrase");
    type("The passphrase again", "clinic passphrase");
    fireEvent.click(screen.getByRole("button", { name: "Create the vault" }));
    await screen.findByText("clinic's page");
    fireEvent.click(screen.getByRole("button", { name: "Download a backup" }));
    expect(screen.queryByLabelText("My Google Drive")).toBeNull();
  });
});
