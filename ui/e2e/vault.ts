import { existsSync, readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

/*
  Each party's page is behind its own vault, locked with a passphrase (src/prod/vault.ts). The
  tests make it, or unlock it in a browser profile that has one, with a synthetic passphrase.
*/

export const PASSPHRASE = "synthetic test passphrase";

const DEVNET_SETUP = new URL("./.devnet.json", import.meta.url);

function devnetAdminSecret(): string | null {
  if (!existsSync(DEVNET_SETUP)) return null;
  try {
    const parsed = JSON.parse(readFileSync(DEVNET_SETUP, "utf8")) as { adminSecret?: string };
    return typeof parsed.adminSecret === "string" ? parsed.adminSecret : null;
  } catch {
    return null;
  }
}

/** Makes or unlocks the vault of the party page open in `page`, in either language. */
export async function openVault(
  page: Page,
  passphrase = PASSPHRASE,
  adminSecret?: string,
): Promise<void> {
  const open = page.getByTestId("vault-open");
  const pass = page.locator("#gate-pass");
  await expect(open.or(pass).first()).toBeVisible({ timeout: 30_000 });
  if (await open.isVisible()) return;
  const secretField = page.locator("#gate-admin-secret");
  if (await secretField.isVisible()) {
    const sk = adminSecret ?? devnetAdminSecret();
    if (sk) await secretField.fill(sk);
  }
  await pass.fill(passphrase);
  const again = page.locator("#gate-again");
  if (await again.isVisible()) await again.fill(passphrase);
  await page.locator("form:has(#gate-pass) button[type=submit]").click();
  await expect(open).toBeVisible({ timeout: 60_000 });
}

/**
 * The value of entry `name` of the role's vault in `page`'s browser, read the way the page does:
 * the key derived from the passphrase. Byte arrays come back as hexadecimal.
 */
export async function vaultEntry(
  page: Page,
  name: string,
  passphrase = PASSPHRASE,
): Promise<unknown> {
  const text = await page.evaluate(
    async ({ entry, pass }) => {
      const db: IDBDatabase = await new Promise((resolve) => {
        const r = indexedDB.open("telesphoros-vault");
        r.onsuccess = () => resolve(r.result);
      });
      const get = (store: string, key: string) =>
        new Promise<unknown>((resolve) => {
          const r = db.transaction(store).objectStore(store).get(key);
          r.onsuccess = () => resolve(r.result);
        });
      const role = entry.split("/")[0];
      const record = (await get("keys", `role:${role}`)) as {
        salt: Uint8Array;
        iterations: number;
      };
      const base = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(pass.normalize("NFC")),
        "PBKDF2",
        false,
        ["deriveKey"],
      );
      const key = await crypto.subtle.deriveKey(
        {
          name: "PBKDF2",
          hash: "SHA-256",
          salt: record.salt as BufferSource,
          iterations: record.iterations,
        },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"],
      );
      const sealed = (await get("entries", entry)) as { iv: Uint8Array; data: ArrayBuffer };
      const plain = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: sealed.iv as BufferSource,
          additionalData: new TextEncoder().encode(entry),
        },
        key,
        sealed.data,
      );
      return new TextDecoder().decode(plain);
    },
    { entry: name, pass: passphrase },
  );
  return JSON.parse(text, (_k, v) =>
    v && typeof v === "object" && typeof v.$bytes === "string" ? v.$bytes : v,
  );
}
