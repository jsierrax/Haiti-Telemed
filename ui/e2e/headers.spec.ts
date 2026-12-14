import { expect, test } from "@playwright/test";

/*
  The built page under the headers Cloudflare Pages sends it with (scripts/page-headers.mjs): runs
  with PAGE_CSP=1, which serves the page with them. Every party's page must load without the
  content security policy refusing anything; the rest of the suite then runs under the same
  policy, so a refused script, worker, WebAssembly module or fetch would fail its own test too.
*/

test.skip(process.env.PAGE_CSP !== "1", "needs PAGE_CSP=1");

test("the page is served with its content security policy", async ({ request }) => {
  const res = await request.get("/");
  const csp = res.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toMatch(/script-src 'self' 'wasm-unsafe-eval' 'sha256-/);
  expect(csp).not.toMatch(/[^-]'unsafe-eval'/);
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
});

for (const path of ["/#/", "/#/patient", "/#/clinic", "/#/admin", "/#/researcher"]) {
  test(`${path} loads without a policy violation`, async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
    });
    await page.addInitScript(() => {
      localStorage.setItem("lang", "en");
      document.addEventListener("securitypolicyviolation", (e) => {
        console.error(
          `Content Security Policy violation: ${e.violatedDirective} ${e.blockedURI || "inline"}`,
        );
      });
    });
    await page.goto(path);
    await expect(page.locator("#root")).not.toBeEmpty();
    await page.waitForLoadState("networkidle");
    expect(violations).toEqual([]);
  });
}
