import { expect, type Page } from "@playwright/test";
import { toView } from "./views";

/*
  Requests come from an approved researcher (contract: approveResearcher, openRequest): the
  researcher makes its identity, the administrator approves its ID, and each request is opened on
  the ledger before its code is given to a patient.
*/

const PROOF = { timeout: 600_000 };

const TEXT = {
  en: {
    make: "Make my identity",
    study: "Study",
    rule: "glucose at or above",
    service: /HRDF's proving service/,
    open: "Open a request",
    section: "New request",
  },
  fr: {
    make: "Créer mon identité",
    study: "Étude",
    rule: "glycémie supérieure ou égale à",
    service: /Le service de preuve de HRDF/,
    open: "Ouvrir une demande",
    section: "Nouvelle demande",
  },
} as const;

/**
 * Makes the researcher's identity on `researcher` (connected) unless it has one, approves it on `admin` (an
 * administrator's page with its secret, in English), and waits until the researcher's page shows
 * it approved. Returns the researcher's ID.
 */
export async function approveResearcher(
  researcher: Page,
  admin: Page,
  lang: "en" | "fr",
  name = "FIU researcher",
): Promise<string> {
  await toView(researcher, "new");
  const make = researcher.getByRole("button", { name: TEXT[lang].make });
  const shown = researcher.getByTestId("researcher-id");
  await expect(make.or(shown).first()).toBeVisible();
  if (await make.isVisible()) await make.click();
  const id = (await shown.textContent()) ?? "";
  expect(id).toMatch(/^[0-9a-f]{64}$/);
  await toView(admin, "researchers");
  await admin.getByLabel("Researcher's name").fill(name);
  await admin.getByLabel("Researcher ID").fill(id);
  await admin.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(admin.getByTestId("action-done")).toBeVisible(PROOF);
  // The page reads the ledger again on its own (every 15 s).
  await expect(researcher.getByTestId("researcher-approved")).toBeVisible({ timeout: 60_000 });
  return id;
}

/**
 * Opens `count` requests for `study` (threshold `threshold`) on the approved researcher's page,
 * proved by HRDF's service, and returns their codes.
 */
export async function openRequests(
  researcher: Page,
  lang: "en" | "fr",
  study: string,
  threshold: number,
  count: number,
): Promise<string[]> {
  const t = TEXT[lang];
  await toView(researcher, "new");
  await researcher
    .getByLabel(t.study, { exact: true })
    .selectOption({ label: `${study} (${t.rule} ${threshold} mg/dL)` });
  await researcher.getByRole("radio", { name: t.service }).check();
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    await researcher
      .getByRole("region", { name: t.section })
      .getByRole("button", { name: t.open, exact: true })
      .click();
    // The new request's code shows in the panel once the request is on the ledger.
    const code = researcher.getByTestId("request-code");
    await expect(code).toBeVisible(PROOF);
    const last = codes.at(-1);
    if (last) await expect(code).not.toHaveText(last, PROOF);
    codes.push((await code.textContent()) ?? "");
  }
  return codes;
}
