import type { Page } from "@playwright/test";

/*
  A role's page shows one view at a time, chosen in its sidebar (doc/comparisons/METIS_DESIGN.md).
  Moving between views must not reload the page: reloading locks the role's vault.
*/

/**
 * Opens `view` of the role's page in `page`: from its tabs at the bottom of a phone's screen when
 * it has them, else from its sidebar, a drawer on a phone.
 */
export async function toView(page: Page, view: string): Promise<void> {
  const tab = page.getByTestId(`tab-${view}`);
  const link = page.getByTestId(`view-${view}`);
  if (await tab.isVisible()) {
    await tab.click();
  } else {
    if (!(await link.isVisible())) await page.getByTestId("sidebar-toggle").click();
    await link.click();
  }
  await page.waitForURL(new RegExp(`#/\\w+/${view}$`));
}

/** Unfolds any folded sections of the clinic's Quick visit form before filling their fields. */
export async function openFormSections(page: Page): Promise<void> {
  const closed = page.locator("form.visit-form details.form-section:not([open]) > summary");
  while ((await closed.count()) > 0) {
    await closed.first().click();
  }
}
