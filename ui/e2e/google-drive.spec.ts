import { expect, type Page, test } from "@playwright/test";
import { openVault } from "./vault";

/*
  The patient's backup in their Google Drive, in a real browser: the sign-in popup, the page Google
  sends it back to (/oauth/google/), the token handed over on a BroadcastChannel while the page's
  Cross-Origin-Opener-Policy has cut the popup from it, and Drive's API. Google's servers are
  stood in for: its sign-in answers at once with a token, and Drive keeps files in memory. With
  PAGE_CSP=1 it runs under the page's real headers.
*/

const SCOPE = "https://www.googleapis.com/auth/drive.appdata";

async function standInForGoogle(page: Page) {
  const files = new Map<string, { name: string; text: string }>();
  const revoked: string[] = [];
  const context = page.context();
  // Google's sign-in: straight back to the redirect URI with a token in the fragment.
  await context.route("https://accounts.google.com/**", (route) => {
    const u = new URL(route.request().url());
    // The page asks for its own Drive folder and nothing else.
    expect(u.searchParams.get("scope")).toBe(SCOPE);
    const back = new URL(u.searchParams.get("redirect_uri") ?? "");
    back.hash = new URLSearchParams({
      state: u.searchParams.get("state") ?? "",
      access_token: `token-${revoked.length + 1}`,
      token_type: "Bearer",
      expires_in: "3599",
      scope: u.searchParams.get("scope") ?? "",
    }).toString();
    return route.fulfill({ status: 302, headers: { Location: back.href } });
  });
  await context.route("https://oauth2.googleapis.com/revoke", (route) => {
    revoked.push(new URLSearchParams(route.request().postData() ?? "").get("token") ?? "");
    return route.fulfill({
      status: 200,
      body: "",
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "GET, POST, DELETE",
  };
  await context.route("https://www.googleapis.com/**", (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (!req.headers().authorization?.startsWith("Bearer token-")) {
      return route.fulfill({ status: 401, headers: cors, body: "{}" });
    }
    const url = new URL(req.url());
    if (url.pathname === "/upload/drive/v3/files") {
      const parts = (req.postData() ?? "").split(/--telesphoros-[0-9a-f]+/);
      const meta = JSON.parse(parts[1]?.split("\r\n\r\n")[1] ?? "{}") as {
        name: string;
        parents: string[];
      };
      expect(meta.parents).toEqual(["appDataFolder"]);
      const text = (parts[2]?.split("\r\n\r\n")[1] ?? "").replace(/\r\n$/, "");
      const id = `file-${files.size + 1}`;
      files.set(id, { name: meta.name, text });
      return route.fulfill({
        headers: cors,
        json: { id, name: meta.name, modifiedTime: "2026-11-27T17:00:00.000Z", size: "1" },
      });
    }
    if (url.pathname === "/drive/v3/files") {
      const list = [...files].map(([id, f]) => ({
        id,
        name: f.name,
        modifiedTime: "2026-11-27T17:00:00.000Z",
      }));
      return route.fulfill({ headers: cors, json: { files: list } });
    }
    const file = files.get(decodeURIComponent(url.pathname.split("/").pop() ?? ""));
    return file
      ? route.fulfill({ headers: cors, body: file.text })
      : route.fulfill({ status: 404, headers: cors, body: "" });
  });
  return { files, revoked };
}

test("a patient saves their backup in Google Drive and restores it in a new browser", async ({
  page,
  browser,
}) => {
  const google = await standInForGoogle(page);
  await page.addInitScript(() => localStorage.setItem("lang", "en"));
  await page.goto("/#/patient");
  await openVault(page);

  await page.getByRole("button", { name: "Back up" }).click();
  await page.getByLabel("My Google Drive").check();
  await page.locator("#backup-pass").fill("drive backup passphrase");
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Save to Google Drive" }).click();
  // The sign-in window opened, came back to /oauth/google/ and closed itself.
  await (await popup).waitForEvent("close", { timeout: 15_000 });
  await expect(page.getByText("Backup saved in your Google Drive.")).toBeVisible();
  const [saved] = [...google.files.values()];
  expect(saved?.name).toMatch(/^telesphoros-patient-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(saved?.text).toContain("telesphoros-vault-backup");
  await expect.poll(() => google.revoked).toEqual(["token-1"]);

  // A new browser profile: no vault, so the page offers to restore, from the same Drive.
  const otherProfile = await browser.newContext();
  const second = await otherProfile.newPage();
  const google2 = await standInForGoogle(second);
  for (const [id, f] of google.files) google2.files.set(id, f);
  await second.addInitScript(() => localStorage.setItem("lang", "en"));
  await second.goto("/#/patient");
  await expect(second.getByRole("heading", { name: "Restore from Google Drive" })).toBeVisible({
    timeout: 30_000,
  });
  const popup2 = second.waitForEvent("popup");
  await second.getByRole("button", { name: "Find my backups in Google Drive" }).click();
  await (await popup2).waitForEvent("close", { timeout: 15_000 });
  await second.locator("#drive-backup-pass").fill("drive backup passphrase");
  await second.locator("form:has(#drive-backup-pass) button[type=submit]").click();
  await expect(second.getByTestId("vault-open")).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => google2.revoked).toEqual(["token-1"]);
  await otherProfile.close();
});
