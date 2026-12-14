import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DemoSession, renderReport, type StepReport } from "../demo/session.js";
import { SimulatorExecutor } from "../demo/simulator-executor.js";
import { LANGS, MESSAGE_KEYS, msg, render, template } from "./messages.js";

const placeholders = (text: string) => new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));

/** Every report of a full simulated demo: both patients, a refusal and an already-done step. */
async function fullDemo(): Promise<StepReport[]> {
  const session = await DemoSession.open(
    new SimulatorExecutor(),
    mkdtempSync(join(tmpdir(), "telesphoros-i18n-")),
  );
  const reports = [await session.setup(), await session.setup()];
  for (const patient of ["patient1", "patient2"] as const) {
    reports.push(
      await session.recordVisit(patient),
      await session.recordVisit(patient),
      await session.checkEligibility(patient),
      await session.grantConsent(patient),
      await session.grantConsent(patient),
      await session.checkEligibility(patient),
      await session.revokeConsent(patient),
      await session.checkEligibility(patient),
    );
  }
  return reports;
}

describe("translations", () => {
  it("uses in French only values the English message provides", () => {
    for (const key of MESSAGE_KEYS) {
      const english = placeholders(template(key, "en"));
      for (const name of placeholders(template(key, "fr"))) {
        expect(english.has(name), `${key}: {${name}}`).toBe(true);
      }
    }
  });

  it("renders every step of the demo in both languages, with no value left unfilled", async () => {
    const reports = await fullDemo();
    expect(reports.some((r) => !r.ok)).toBe(true); // refusals are covered too
    for (const lang of LANGS) {
      for (const report of reports) {
        const text = JSON.stringify(renderReport(report, lang));
        expect(text, text).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("really translates: no French report is the English one", async () => {
    for (const report of await fullDemo()) {
      const en = renderReport(report, "en");
      const fr = renderReport(report, "fr");
      expect(fr.title).not.toBe(en.title);
      fr.actions.forEach((action, i) => {
        expect(action).not.toBe(en.actions[i]);
      });
    }
  });

  it("names a party inside a sentence with its article in French, capitalized at the start", () => {
    const title = msg("visit.title", {
      clinic: msg("ref.satellite"),
      patient: msg("ref.patient1"),
    });
    expect(render(title, "en")).toBe("1. Satellite clinic 1 records a visit for Patient SYN-0001");
    expect(render(title, "fr")).toBe(
      "1. La clinique satellite 1 enregistre une consultation pour le patient SYN-0001",
    );
    const asks = msg("eligibility.title", {
      researcher: msg("ref.researcher"),
      patient: msg("ref.patient2"),
    });
    expect(render(asks, "en")).toBe(
      "3. The FIU researcher asks whether Patient SYN-0002 qualifies",
    );
    expect(render(asks, "fr")).toBe(
      "3. L'équipe de recherche de la FIU demande si le patient SYN-0002 remplit les critères",
    );
  });

  it("writes decimals the reader's way", () => {
    const line = msg("view.clinic.labs", {
      glucose: 152,
      hdl: 71,
      ldl: 160,
      hct: 45.1,
      hb: 13.6,
      creatinine: 1.2,
    });
    expect(render(line, "en")).toContain("creatinine 1.2");
    expect(render(line, "fr")).toContain("créatinine 1,2");
    expect(render(line, "fr")).toContain("Ht 45,1 %");
  });

  it("refuses to render a message with a missing value", () => {
    expect(() => render(msg("visit.onChain"), "en")).toThrow("no value for {commitment}");
  });
});

describe("the contract's refusals", () => {
  it("are explained in both languages, the administrator's and the clinic's included", async () => {
    const { reasonMessage } = await import("../demo/session.js");
    for (const reason of [
      "not the administrator",
      "study already exists",
      "not a registered clinic",
    ]) {
      const message = reasonMessage(reason);
      expect(message, reason).not.toBeNull();
      if (message) {
        expect(render(message, "en")).toBe(reason);
        expect(render(message, "fr")).not.toBe(reason);
      }
    }
    expect(reasonMessage("something else")).toBeNull();
  });
});
