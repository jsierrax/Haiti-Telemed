// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
  WCAG AA contrast for the design tokens (src/prod/theme.css), in the four themes (Mono and
  Electric, light and night): 4.5:1 for text on every surface it sits on, 3:1 for the edges of form
  fields, the focus ring and the accent's fills. Electric's blocks only override some tokens: the
  others come from Mono in the same light or night.
*/

const css = readFileSync(join(import.meta.dirname, "theme.css"), "utf8");
const tokens = (selector: string) => {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`no ${selector} in theme.css`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]),
  ) as Record<string, string>;
};
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};

const light = tokens(":root {");
const night = tokens(':root[data-theme="dark"] {');
const THEMES = {
  "Mono, light": light,
  "Mono, night": { ...light, ...night },
  "Electric, light": { ...light, ...tokens(':root[data-set="electric"] {') },
  "Electric, night": {
    ...light,
    ...night,
    ...tokens(':root[data-theme="dark"][data-set="electric"] {'),
  },
};

for (const [name, t] of Object.entries(THEMES)) {
  describe(`contrast in ${name}`, () => {
    const at = (k: string) => t[k] ?? "";
    it("text, muted text and status colours on every surface: at least 4.5:1", () => {
      for (const fg of ["text", "muted", "success", "danger", "progress"]) {
        for (const bg of ["bg", "panel", "surface", "surface-2"]) {
          expect(ratio(at(fg), at(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
    it("text on the accent and on the main button: at least 4.5:1", () => {
      expect(ratio(at("on-accent"), at("accent")), "on-accent").toBeGreaterThanOrEqual(4.5);
      expect(ratio(at("primary-fg"), at("primary-bg")), "primary").toBeGreaterThanOrEqual(4.5);
    });
    it("field edges, the focus ring, the accent and the brand: at least 3:1", () => {
      for (const ui of ["border-strong", "focus", "accent", "brand"]) {
        for (const bg of ["bg", "panel"]) {
          expect(ratio(at(ui), at(bg)), `${ui} on ${bg}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
  });
}
