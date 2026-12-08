import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { installStandin } from "./standin";

/* Step 1 of doc/PREPROD_UI.md: the production page loads, keeps secrets, and connects a wallet. */

const DEV = "http://localhost:5174";
const VAULT_MODULE = `/@fs${fileURLToPath(new URL("../src/prod/vault.ts", import.meta.url))}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("lang") === null) localStorage.setItem("lang", "en");
  });
});

test("without a wallet: the network, the storage, and that a patient needs none", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("a local devnet, for testing")).toBeVisible();
  await expect(page.getByText(/No Midnight wallet in this browser/)).toBeVisible();
  await expect(page.getByTestId("vault-ready")).toContainText("0 entries stored.");
  await expect(page.getByText("Guided demo")).toHaveCount(0);
});

test("home lists public roles separately from HRDF admin, and admin gate refuses unauthorized vault creation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("a.role-row")).toHaveCount(3);
  const roleHrefs = await page
    .locator("a.role-row")
    .evaluateAll((els) => els.map((el) => el.getAttribute("href")));
  expect(roleHrefs).toEqual(["#/patient", "#/clinic", "#/researcher"]);

  const adminLink = page.getByTestId("admin-link");
  await expect(adminLink).toBeVisible();
  await expect(adminLink).toHaveAttribute("href", "#/admin");
  await adminLink.click();

  await expect(page.getByTestId("gate-admin-notice")).toBeVisible();
  await expect(page.locator("#gate-admin-secret")).toBeVisible();

  // Submitting a random secret without a matching on-chain ledger hash is refused, and no vault is created.
  await page.locator("#gate-admin-secret").fill("11".repeat(32));
  await page.locator("#gate-pass").fill("synthetic test passphrase");
  await page.locator("#gate-again").fill("synthetic test passphrase");
  await page.locator("form:has(#gate-pass) button[type=submit]").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByTestId("vault-open")).toHaveCount(0);

  // Confirm IndexedDB has no admin vault key created.
  const hasAdminVault = await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === "telesphoros-vault")) return false;
    const db: IDBDatabase = await new Promise((resolve) => {
      const r = indexedDB.open("telesphoros-vault");
      r.onsuccess = () => resolve(r.result);
    });
    if (!db.objectStoreNames.contains("keys")) return false;
    return await new Promise<boolean>((resolve) => {
      const r = db.transaction("keys").objectStore("keys").get("role:admin");
      r.onsuccess = () => resolve(r.result !== undefined);
    });
  });
  expect(hasAdminVault).toBe(false);
});

test("each role's vault keeps only ciphertext, and opens only with its passphrase", async ({
  page,
}) => {
  await page.goto(DEV);
  const result = await page.evaluate(async (path) => {
    const { createRoleVault, unlockRoleVault } = await import(/* @vite-ignore */ path);
    const vault = await createRoleVault("patient", "the patient's passphrase");
    const secret = new Uint8Array(32).fill(7);
    await vault.put("patient/secret", {
      secret,
      note: "PLAINTEXT-MARKER",
      salt: 12345678901234567890n,
    });
    const back = await vault.get("patient/secret");
    await createRoleVault("clinic", "the clinic's passphrase");

    const db: IDBDatabase = await new Promise((resolve) => {
      const r = indexedDB.open("telesphoros-vault");
      r.onsuccess = () => resolve(r.result);
    });
    const all = (store: string) =>
      new Promise<unknown[]>((resolve) => {
        const r = db.transaction(store).objectStore(store).getAll();
        r.onsuccess = () => resolve(r.result);
      });
    const raw = (await all("entries")) as { data: ArrayBuffer }[];
    const keys = await all("keys");
    const refused = async (role: string, pass: string) => {
      try {
        await unlockRoleVault(role, pass);
        return "opened";
      } catch (e) {
        return (e as { problem?: string }).problem;
      }
    };
    return {
      same:
        back.note === "PLAINTEXT-MARKER" &&
        back.salt === 12345678901234567890n &&
        back.secret.every((b: number) => b === 7),
      leaked: raw.some((r) => new TextDecoder().decode(r.data).includes("PLAINTEXT-MARKER")),
      keysStored: keys.some((k) => k instanceof CryptoKey),
      wrong: await refused("patient", "not the passphrase"),
      otherRole: await refused("patient", "the clinic's passphrase"),
    };
  }, VAULT_MODULE);
  expect(result).toEqual({
    same: true,
    leaked: false,
    keysStored: false,
    wrong: "wrong",
    otherRole: "wrong",
  });

  // After a reload the vault is locked; its passphrase opens it again.
  await page.reload();
  const again = await page.evaluate(async (path) => {
    const { unlockRoleVault } = await import(/* @vite-ignore */ path);
    const vault = await unlockRoleVault("patient", "the patient's passphrase");
    return (await vault.get("patient/secret")).note;
  }, VAULT_MODULE);
  expect(again).toBe("PLAINTEXT-MARKER");
});

test("connects the stand-in wallet and shows its addresses", async ({ page }) => {
  const wallet = await installStandin(page);
  await page.goto("/");
  await expect(page.getByText("Stand-in wallet")).toBeVisible();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("wallet-details")).toBeVisible();
  await expect(page.getByTestId("wallet-unshielded")).toBeHidden();
  await page.getByTestId("wallet-details").locator("summary").click();
  await expect(page.getByTestId("wallet-unshielded")).toBeVisible();
  // The page checks the wallet's network before reading anything else from it.
  expect(wallet.calls.slice(0, 2)).toEqual(["connect", "getConfiguration"]);
  const expected = (await wallet.handle("getUnshieldedAddress", [])) as {
    value: { unshieldedAddress: string };
  };
  await expect(page.getByTestId("wallet-unshielded")).toHaveText(expected.value.unshieldedAddress);
  await expect(page.getByText("http://127.0.0.1:8088/api/v4/graphql")).toBeVisible();

  await page.getByRole("button", { name: "Forget the connection" }).click();
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
});

test("says when the person declines the connection", async ({ page }) => {
  const wallet = await installStandin(page);
  wallet.declineNext = true;
  await page.goto("/");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("The connection was declined in the wallet.");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("wallet-details")).toBeVisible();
});

test("refuses a wallet on another network, in French", async ({ page }) => {
  await installStandin(page, { networkId: "preview" });
  await page.addInitScript(() => localStorage.setItem("lang", "fr"));
  await page.goto("/");
  await page.getByRole("button", { name: "Connecter", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Le portefeuille est sur un autre réseau (preview). Passez-le sur undeployed, puis connectez-le à nouveau.",
  );
  await expect(page.getByTestId("wallet-unshielded")).toHaveCount(0);
});

test("refuses a wallet with another DApp Connector version", async ({ page }) => {
  await installStandin(page, { apiVersion: "3.0.0" });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "another version of the DApp Connector (3.0.0)",
  );
});

test("switches language, mode and colours, and keeps the pick", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Passer en français" }).click();
  await expect(page.getByRole("heading", { name: "Qui êtes-vous ?" })).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  const theme = await page.locator("html").getAttribute("data-theme");
  await page.getByRole("switch", { name: "Mode nuit" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", theme ?? "");
  // Mono by default; Electric adds Midnight blue, and is still there after a reload.
  await expect(page.locator("html")).not.toHaveAttribute("data-set", "electric");
  await page.getByRole("switch", { name: "Couleurs Electric" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-set", "electric");
  await expect(page.getByRole("switch", { name: "Couleurs Electric" })).toBeChecked();
});

test.describe("on the local devnet", () => {
  test.skip(process.env.DEVNET !== "1", "set DEVNET=1 with the devnet running");
  test.setTimeout(600_000);

  test("a live wallet: balances, and the ledger read through its indexer", async ({ page }) => {
    const wallet = await installStandin(page, { live: true });
    try {
      await page.goto("/");
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(page.getByTestId("wallet-details")).toBeVisible();
      const seen = await page.evaluate(async () => {
        const w = window.midnight?.standin;
        if (!w) throw new Error("no wallet");
        const api = await w.connect("undeployed");
        const dust = await api.getDustBalance();
        const config = await api.getConfiguration();
        const res = await fetch(config.indexerUri, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: "{ block { height } }" }),
        });
        const body = await res.json();
        return { dust: dust.balance > 0n, height: body.data.block.height as number };
      });
      expect(seen.dust).toBe(true);
      expect(seen.height).toBeGreaterThan(0);
    } finally {
      await wallet.stop();
    }
  });
});

test("the development server serves the same page", async ({ page }) => {
  await page.goto(DEV);
  await expect(page.getByText("a local devnet, for testing")).toBeVisible();
});

test("the production build carries none of the demo", () => {
  // Built by the web server in playwright.config.ts before the tests run.
  const assets = fileURLToPath(new URL("../dist-prod/assets/", import.meta.url));
  const js = readdirSync(assets)
    .filter((f) => f.endsWith(".js"))
    .map((f) => readFileSync(assets + f, "utf8"))
    .join("\n");
  for (const demo of ["/api/", "Guided demo", "SYN-0001", "Fill with an example", "simulator"]) {
    expect(js, demo).not.toContain(demo);
  }
});

test("on a phone, no page is wider than the screen", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("lang", "fr"));
  await installStandin(page);
  for (const path of ["/", "/#/admin", "/#/clinic", "/#/patient", "/#/researcher"]) {
    await page.goto(path);
    await page.waitForTimeout(1500);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, path).toBeLessThanOrEqual(390);
  }
  await context.close();
});
