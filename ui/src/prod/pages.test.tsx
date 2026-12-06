import "fake-indexeddb/auto";
import { visitFromInput } from "@telesphoros/backend/data/entry";
import { newBundle } from "@telesphoros/backend/storage/bundle";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../lib/lang";
import { parseRequestCode } from "../lib/requestCode";
import { emptyVisit } from "../lib/visitForm";
import LedgerPanel from "./components/LedgerPanel";
import {
  GROUP_FIELDS,
  labValuesOf,
  latestVisitFor,
  returningPatientsOf,
  sectionState,
  VisitFormFields,
  visitFieldLabel,
  visitProblemText,
} from "./components/VisitForm";
import { translateProd } from "./i18n";
import AdminPage from "./pages/AdminPage";
import ClinicPage from "./pages/ClinicPage";
import ResearcherPage, { requestCodeOf } from "./pages/ResearcherPage";
import { routeOf } from "./router";
import { readSettings, type Settings } from "./settings";
import { vault } from "./store";
import { studyIdOf, studyNameOf } from "./studies";
import { freshVaults } from "./testVaults";
import { commitmentHex } from "./visitCopy";

const result = readSettings({
  VITE_CONTRACT_ADDRESS: "ab".repeat(32),
  VITE_NETWORK_ID: "undeployed",
  VITE_PROVERS: "device,service",
  VITE_PAYERS: "own",
  VITE_HRDF_SERVICE: "http://127.0.0.1:8790",
});
const settings = (result.ok ? result.settings : null) as Settings;

beforeEach(async () => {
  setLang("en");
  await freshVaults();
});
afterEach(() => cleanup());

describe("routes", () => {
  it("chooses the page from the address", () => {
    expect(routeOf("")).toBe("home");
    expect(routeOf("#/")).toBe("home");
    expect(routeOf("#/clinic")).toBe("clinic");
    expect(routeOf("#/demo")).toBe("notfound");
  });
});

describe("study names", () => {
  it("pads the name to 32 bytes, as the demo does", () => {
    const id = studyIdOf(" FIU diabetes ");
    expect(id).toHaveLength(32);
    expect(studyNameOf(id as Uint8Array)).toBe("FIU diabetes");
    expect(studyIdOf("")).toBeNull();
    expect(studyIdOf("é".repeat(17))).toBeNull();
  });
});

describe("the administrator's page", () => {
  it("asks for a wallet first", () => {
    render(<AdminPage settings={settings} />);
    expect(screen.getByText(/Connect your wallet: it pays the administrator's fees/)).toBeTruthy();
  });
});

describe("the clinic's page", () => {
  it("creates the clinic's secret and shows its ID, in French", async () => {
    act(() => setLang("fr"));
    render(<ClinicPage settings={settings} />);
    const site = await screen.findByLabelText("Quel site est-ce ?");
    fireEvent.change(site, { target: { value: "Satellite clinic 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Créer le secret de la clinique" }));
    const id = await screen.findByTestId("clinic-id");
    expect(id.textContent).toMatch(/^[0-9a-f]{64}$/);
    expect(screen.getByRole("heading", { name: "Satellite clinic 1" })).toBeTruthy();
    // The secret is kept in the vault, and the ID shown is computed from it, not the secret.
    const kept = await (await vault("clinic")).get<{ secret: Uint8Array }>("clinic/identity");
    expect(kept?.secret).toHaveLength(32);
    expect(id.textContent).not.toContain(
      Array.from(kept?.secret ?? [], (b) => b.toString(16).padStart(2, "0")).join(""),
    );
  });
});

describe("the researcher's page", () => {
  it("asks for a wallet first, in French", () => {
    act(() => setLang("fr"));
    render(<ResearcherPage settings={settings} />);
    expect(
      screen.getByText(/Connectez votre portefeuille : la page lit le registre à travers lui/),
    ).toBeTruthy();
  });

  it("shows one view at a time, chosen in its sidebar, each with its own title", async () => {
    for (const [hash, title] of [
      ["#/researcher", "New request"],
      ["#/researcher/answers", "Answers"],
      ["#/researcher/waiting", "Waiting"],
      ["#/researcher/files", "Proof files"],
      ["#/researcher/activity", "Activity"],
    ] as const) {
      window.location.hash = hash;
      const { unmount } = render(<ResearcherPage settings={settings} />);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
      expect(screen.getByRole("link", { current: "page" }).textContent).toContain(title);
      unmount();
    }
    window.location.hash = "#/";
  });

  it("makes request codes the patient's page reads", () => {
    const code = requestCodeOf({ study: "ab".repeat(32), requestSecret: "cd".repeat(32) });
    expect(parseRequestCode(code)).toEqual({
      study: "ab".repeat(32),
      requestSecret: "cd".repeat(32),
    });
  });
});

describe("reading the ledger", () => {
  it("reads it again on its own, so a page left open sees new studies", async () => {
    const { useLedger } = await import("./store");
    const { renderHook, waitFor } = await import("@testing-library/react");
    let calls = 0;
    const fetchSpy = (async () => {
      calls++;
      return new Response(JSON.stringify({ data: { contractAction: null } }));
    }) as typeof fetch;
    const original = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      renderHook(() => useLedger("http://indexer.test", "ab".repeat(32), 50));
      await waitFor(() => expect(calls).toBeGreaterThanOrEqual(3));
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("the clinic's form, in sections", () => {
  const noop = () => {};

  it("shows one section on its own, its legend kept for screen readers, in French", () => {
    act(() => setLang("fr"));
    render(
      <VisitFormFields
        only="labs"
        input={emptyVisit()}
        setInput={noop}
        patientRef=""
        setPatientRef={noop}
        problems={{ glucose: "notANumber" }}
      />,
    );
    expect(screen.getByRole("group", { name: "3. Analyses" })).toBeTruthy();
    expect(screen.getByText("3. Analyses").className).toBe("visually-hidden");
    expect(screen.getByLabelText(/Glycémie/).getAttribute("aria-invalid")).toBe("true");
    // Nothing from the other sections.
    expect(screen.queryByLabelText(/Fréquence cardiaque/)).toBeNull();
    expect(document.getElementById("f-patientRef")).toBeNull();
  });

  it("tells each section to fill in, done, or with fields to correct", () => {
    const input = emptyVisit();
    expect(sectionState("patient", input, "", {})).toBe("toFill");
    expect(sectionState("doctor", input, "", {})).toBe("done");
    const patient = {
      ...input,
      patient: { localId: "AQ-1", age: "40", sex: "F", language: "ht" },
    };
    expect(sectionState("patient", patient, "ab".repeat(32), {})).toBe("done");
    const labs = Object.fromEntries(GROUP_FIELDS.labs.map((k) => [k, "1"]));
    expect(sectionState("labs", { ...input, values: labs }, "", {})).toBe("done");
    expect(
      sectionState("labs", { ...input, values: labs }, "", {
        glucose: "notANumber",
        hdl: "tooManyDecimals",
        age: "required",
      }),
    ).toBe(2);
  });

  it("explains what is wrong with non-numeric fields like the patient's pseudonym", () => {
    const tEn = (k: Parameters<typeof translateProd>[1], v?: Record<string, string | number>) =>
      translateProd("en", k, v);
    expect(visitFieldLabel("patientRef", tEn)).toBe("Patient's pseudonym");
    expect(visitProblemText("patientRef", "invalid", tEn, "en")).toContain("patient's card");
    expect(visitProblemText("visitDate", "invalid", tEn, "en")).toContain("YYYY-MM-DD");
    expect(visitProblemText("localId", "tooLong", tEn, "en")).toMatch(/At most \d+ characters/);
  });

  it("finds a returning patient's latest visit and copies only labs, not triage vitals", () => {
    const make = (date: string, glucose: string) =>
      newBundle(
        visitFromInput(
          {
            patient: { localId: "AQ-09", age: "34", sex: "F", language: "ht" },
            visitDate: date,
            values: {
              heartRate: "80",
              oxygen: "98",
              respiratoryRate: "16",
              systolic: "120",
              diastolic: "78",
              temperatureC: "36.7",
              bmi: "24.1",
              hematocrit: "40.2",
              glucose,
              hdl: "50",
              ldl: "110",
              hemoglobin: "13.4",
              creatinine: "0.85",
            },
            notes: { ecg: "", otoscope: "" },
          },
          "Aquin Community Hospital",
          new Date("2026-12-06"),
        ),
        new Uint8Array(32).fill(1),
        new Uint8Array(32).fill(2),
        (n) => new Uint8Array(n).fill(3),
      );
    const earlier = make("2026-12-05", "110");
    const todayB = make("2026-12-06", "148");
    const card = `tpc1.${"02".repeat(32)}.${"09".repeat(32)}`;
    expect(latestVisitFor([earlier, todayB], card)?.visit.labs.glucose).toBe(148);
    expect(latestVisitFor([earlier, todayB], card, "2026-12-06")?.visit.labs.glucose).toBe(148);
    expect(latestVisitFor([earlier], card, "2026-12-06")).toBeNull();
    const labs = labValuesOf(todayB);
    expect(Object.keys(labs).sort()).toEqual([...GROUP_FIELDS.labs].sort());
    expect(labs.glucose).toBe("148");
    expect(labs.heartRate).toBeUndefined();

    const encPub = "09".repeat(32);
    const list = returningPatientsOf([earlier, todayB], { [commitmentHex(todayB)]: encPub });
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      patientRef: "02".repeat(32),
      card: `tpc1.${"02".repeat(32)}.${encPub}`,
      localId: "AQ-09",
      age: 34,
      sex: "F",
      language: "ht",
      lastDate: "2026-12-06",
    });
  });
});

describe("the public ledger at a glance", () => {
  it("says it needs a reader when there is no wallet and no HRDF service", () => {
    const bare = readSettings({
      VITE_CONTRACT_ADDRESS: "ab".repeat(32),
      VITE_NETWORK_ID: "undeployed",
      VITE_PAYERS: "own",
    });
    render(<LedgerPanel settings={(bare.ok ? bare.settings : null) as Settings} />);
    expect(screen.getByText("Connect a wallet to read the ledger.")).toBeTruthy();
    expect(screen.queryByTestId("ledger-stats")).toBeNull();
  });
});
