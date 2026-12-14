import { expect, type Page, test } from "@playwright/test";
import { installStandin } from "./standin";
import { openVault } from "./vault";

/*
  Step 8 of doc/comparisons/METIS_DESIGN.md (step 7 of doc/PREPROD_WEB_APP_DESIGN.md before it):
  every page, on a phone and on a computer, in light and night, Mono and Electric, used with the
  keyboard alone, and still for people who ask for less motion. Contrast is checked on the design
  tokens in src/prod/theme.test.ts; the components' keyboard use and their roles in the unit tests.
*/

const PAGES = ["/", "/#/admin", "/#/clinic", "/#/patient", "/#/researcher"];
const SIZES = {
  phone: { width: 390, height: 844 },
  computer: { width: 1280, height: 900 },
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("lang") === null) localStorage.setItem("lang", "en");
  });
  await installStandin(page);
});

for (const [size, viewport] of Object.entries(SIZES)) {
  for (const scheme of ["dark", "light"] as const) {
    test(`every page on a ${size}, ${scheme}: one title, nothing wider than the screen`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(page.getByRole("main")).toBeVisible();
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(width, path).toBeLessThanOrEqual(viewport.width);
      }
      // The theme follows the system's setting.
      const bg = await page.evaluate(
        () => getComputedStyle(document.documentElement).backgroundColor,
      );
      expect(bg).toBe(scheme === "dark" ? "rgb(10, 10, 10)" : "rgb(255, 255, 255)");
    });
  }
}

/** What has the keyboard's focus: whether it shows a focus ring, and what it is. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    // A control drawn by its label (a segmented choice, a button opening a file) shows the ring
    // on the label.
    const drawn =
      getComputedStyle(el).opacity === "0" || el.classList.contains("visually-hidden")
        ? (el.closest("label") ?? el)
        : el;
    const style = getComputedStyle(drawn);
    const ring = style.outlineStyle !== "none" || style.boxShadow !== "none";
    const box = drawn.getBoundingClientRect();
    return {
      what: `${el.tagName.toLowerCase()} ${el.getAttribute("name") ?? ""} ${(el.textContent ?? "").trim().slice(0, 30)}`,
      ring,
      seen: box.width > 0 && box.height > 0,
    };
  });

for (const path of PAGES) {
  test(`with the keyboard alone, ${path}: each control in turn, with a visible focus`, async ({
    page,
  }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // On a party's page, its vault's form: the title shows while the vault's state loads.
    if (path !== "/") await expect(page.locator("#gate-pass")).toBeVisible();
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      const f = await focused(page);
      if (!f) break;
      expect(f.ring, f.what).toBe(true);
      expect(f.seen, f.what).toBe(true);
      seen.add(f.what);
    }
    // At least the brand, the language, the theme, the wallet and the page's own controls: on a
    // party's page, its vault's form (the page itself shows once the vault is unlocked).
    expect(seen.size).toBeGreaterThanOrEqual(6);
  });
}

for (const scheme of ["dark", "light"] as const) {
  test(`every page in Electric, ${scheme}: one title, nothing wider, Midnight blue as the accent`, async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem("theme-set", "electric"));
    await page.setViewportSize(SIZES.computer);
    await page.emulateMedia({ colorScheme: scheme });
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("data-set", "electric");
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width, path).toBeLessThanOrEqual(SIZES.computer.width);
    }
    const accent = await page.evaluate(
      () =>
        getComputedStyle(document.querySelector(".set-toggle__swatch") as Element).backgroundColor,
    );
    expect(accent).toBe(scheme === "dark" ? "rgb(82, 82, 255)" : "rgb(0, 0, 254)");
  });
}

test("Quick Find with the keyboard alone: Ctrl+K, a few letters, Enter", async ({ page }) => {
  await page.goto("/#/clinic");
  await openVault(page);
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("to give");
  await expect(dialog.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/clinic\/give$/);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("page-view")).toHaveText("To give");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("To give");
});

test("connected as one role, another role's page is the connect screen", async ({ page }) => {
  await page.goto("/#/clinic");
  await expect(page.getByRole("navigation", { name: "Pages" })).toHaveCount(0);
  await openVault(page);
  const chip = page.getByTestId("role-chip");
  await expect(chip.getByRole("link")).toHaveText("Clinic");

  await page.goto("/#/patient");
  await expect(page.getByTestId("other-role")).toContainText("You're connected as Clinic");
  await expect(page.locator("#gate-pass")).toHaveCount(0);

  // With the keyboard: disconnect, which locks the clinic's vault and goes home.
  await chip.getByRole("button", { name: "Disconnect" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/$/);
  await expect(chip).toHaveCount(0);
  await page.goto("/#/clinic");
  await expect(page.locator("#gate-pass")).toBeVisible();
  await expect(page.locator("#gate-again")).toHaveCount(0);
});

test("for less motion, nothing moves", async ({ page }) => {
  // In milliseconds: the browser may give the token back as ".16s".
  const motion = () =>
    page.evaluate(() => {
      const v = getComputedStyle(document.documentElement).getPropertyValue("--motion").trim();
      return v.endsWith("ms") ? Number.parseFloat(v) : Number.parseFloat(v) * 1000;
    });
  await page.goto("/");
  expect(await motion()).toBe(160);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await motion()).toBe(0);
});

test("the connect card beside its aside; a role's sidebar beside its view, a drawer on a phone", async ({
  browser,
}) => {
  const ratio = (page: Page, left: string, right: string) =>
    page.evaluate(
      ([l, r]) => {
        const a = document.querySelector(l as string)?.getBoundingClientRect();
        const b = document.querySelector(r as string)?.getBoundingClientRect();
        return a && b ? { ratio: a.width / b.width, side: b.left >= a.right } : null;
      },
      [left, right],
    );
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await installStandin(page);
  // The connect screen: the card, with the ledger and this browser beside it.
  await page.goto("/");
  await page.locator(".connect__aside").waitFor();
  expect((await ratio(page, ".connect__card", ".connect__aside"))?.side).toBe(true);
  // A role's page: its sidebar of views beside the view; on a phone, a drawer, closed until opened.
  await page.goto("/#/researcher");
  await openVault(page);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.locator(".role-layout__content").waitFor();
  expect((await ratio(page, ".sidebar", ".role-layout__content"))?.side).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("navigation", { name: "Views" })).toBeHidden();
  await page.getByTestId("sidebar-toggle").click();
  await expect(page.getByRole("navigation", { name: "Views" })).toBeVisible();
  await page.getByTestId("view-answers").click();
  await expect(page.getByRole("navigation", { name: "Views" })).toBeHidden();
  await expect(page.getByTestId("page-view")).toHaveText("Answers");
  await context.close();
});

test("single-section views fill the workspace cleanly and two-section views split into equal side-by-side columns", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("lang", "en"));
  await installStandin(page);

  // 1-section view: Researcher / Proof files fills .role-layout__content cleanly (centered/full-width, not left-pinned 48rem).
  await page.goto("/#/researcher/files");
  await openVault(page);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.locator(".view-layout__list").waitFor();
  const fullWidth = await page.evaluate(() => {
    const content = document.querySelector(".role-layout__content")?.getBoundingClientRect();
    const list = document.querySelector(".view-layout__list")?.getBoundingClientRect();
    if (!content || !list) return null;
    const leftGap = list.left - content.left;
    const rightGap = content.right - list.right;
    return {
      widthRatio: list.width / content.width,
      diff: Math.abs(leftGap - rightGap),
    };
  });
  expect(fullWidth).not.toBeNull();
  expect(fullWidth?.widthRatio).toBeGreaterThan(0.85);
  expect(fullWidth?.diff).toBeLessThanOrEqual(4);

  // 2-section view: Clinic / Stations Welcome desk splits into equal-height side-by-side columns.
  await page.getByTestId("role-chip").getByRole("button", { name: "Disconnect" }).click();
  await page.goto("/#/clinic/stations");
  await openVault(page);
  await page.locator(".welcome-grid").waitFor();
  const split = await page.evaluate(() => {
    const cols = [...document.querySelectorAll(".welcome-grid > .welcome-col")].map((el) =>
      el.getBoundingClientRect(),
    );
    if (cols.length !== 2) return null;
    const [a, b] = cols as [DOMRect, DOMRect];
    return {
      sideBySide: b.left >= a.right,
      heightDiff: Math.abs(a.height - b.height),
      widthRatio: a.width / b.width,
    };
  });
  expect(split).not.toBeNull();
  expect(split?.sideBySide).toBe(true);
  expect(split?.heightDiff).toBeLessThanOrEqual(2);
  expect(split?.widthRatio).toBeGreaterThan(0.9);
  expect(split?.widthRatio).toBeLessThan(1.2);
  await context.close();
});
