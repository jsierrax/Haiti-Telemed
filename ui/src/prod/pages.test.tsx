import "fake-indexeddb/auto";
import { visitFromInput } from "@telesphoros/backend/data/entry";
import { newBundle } from "@telesphoros/backend/storage/bundle";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/lang";
import { parseRequestCode } from "../lib/requestCode";
import { emptyVisit } from "../lib/visitForm";
import * as callModule from "./chain/call";
import * as hrdfModule from "./chain/hrdf";
import * as indexer from "./chain/indexer";
import * as proversModule from "./chain/provers";
import * as readModule from "./chain/read";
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
import * as proofFile from "./proofFile";
import { routeOf } from "./router";
import { readSettings, type Settings } from "./settings";
import { vault } from "./store";
import { studyIdOf, studyNameOf } from "./studies";
import { freshVaults } from "./testVaults";
import { toHex } from "./vault";
import { commitmentHex } from "./visitCopy";
import { setConnection } from "./wallet";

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
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "#/";
  act(() => setConnection(null));
});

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
    window.location.hash = "#/clinic/new";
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

  it("folds the clinic card, triage, labs and doctor sections by default, leaving only patient open", async () => {
    window.location.hash = "#/clinic/new";
    await (await vault("clinic")).put("clinic/identity", {
      secret: new Uint8Array(32).fill(7),
      site: "Aquin Community Hospital",
    });
    vi.spyOn(indexer, "readLedger").mockResolvedValue({
      clinics: { findPathForLeaf: () => ({ leaf: new Uint8Array(32), path: [] }) },
    } as never);
    act(() =>
      setConnection({
        wallet: { key: "test", name: "Test wallet", apiVersion: "4.0.1" },
        api: {} as never,
        config: {
          indexerUri: "http://127.0.0.1:8088/api/v4/graphql",
          indexerWsUri: "ws://127.0.0.1:8088/api/v4/graphql/ws",
          substrateNodeUri: "ws://127.0.0.1:9944",
          networkId: "undeployed",
        },
        addresses: {
          shielded: "s",
          unshielded: "mn_addr_preprod1pj0000000000d2wku",
          dust: "d",
          coinPublicKey: "aa",
          encryptionPublicKey: "bb",
        },
      }),
    );

    const { container } = render(<ClinicPage settings={settings} />);
    await screen.findByTestId("clinic-registered");

    const standing = screen.getByTestId("clinic-standing") as HTMLDetailsElement;
    expect(standing.tagName).toBe("DETAILS");
    expect(standing.open).toBe(false);

    const sectionOf = (title: string) => {
      const summary = Array.from(container.querySelectorAll("form.visit-form summary")).find((el) =>
        el.textContent?.includes(title),
      );
      expect(summary).toBeTruthy();
      return summary?.parentElement as HTMLDetailsElement;
    };

    expect(sectionOf("1. Patient (nurse)").open).toBe(true);
    expect(sectionOf("2. Triage").open).toBe(false);
    expect(sectionOf("3. Labs").open).toBe(false);
    expect(sectionOf("4. Doctor").open).toBe(false);

    const triageSummary = sectionOf("2. Triage").querySelector("summary");
    expect(triageSummary).toBeTruthy();
    if (triageSummary) fireEvent.click(triageSummary);
    expect(sectionOf("2. Triage").open).toBe(true);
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

  it("exports de-identified answers in CSV, JSON, and Markdown without leaking request secrets", async () => {
    const { pureCircuits } = await import(
      "@telesphoros/contract/managed/telesphoros/contract/index.js"
    );
    const studyBytes = studyIdOf("Glucose") as Uint8Array;
    const studyHex = toHex(studyBytes);
    const secretA = "aa".repeat(32);
    const secretB = "bb".repeat(32);
    const keyA = toHex(pureCircuits.requestKey(new Uint8Array(32).fill(0xaa), studyBytes));
    const keyB = toHex(pureCircuits.requestKey(new Uint8Array(32).fill(0xbb), studyBytes));
    const participantA = new Uint8Array(32).fill(0xe1);

    const v = await vault("researcher");
    await v.put("researcher/secret", new Uint8Array(32).fill(9));
    await v.put("researcher/requests", [
      { study: studyHex, requestSecret: secretA, at: "2026-12-09T03:41:00.000Z" },
      { study: studyHex, requestSecret: secretB, at: "2026-12-09T05:24:00.000Z" },
    ]);

    const fakeLedger = {
      studies: [[studyBytes, { glucoseThreshold: 140n }]],
      researchers: { findPathForLeaf: () => null },
      requests: {
        member: (k: Uint8Array) => toHex(k) === keyA || toHex(k) === keyB,
      },
      answers: {
        size: () => 1n,
        member: (k: Uint8Array) => toHex(k) === keyA,
        lookup: () => ({ study: studyBytes, participant: participantA, eligible: false }),
      },
    };
    vi.spyOn(indexer, "readLedger").mockResolvedValue(fakeLedger as never);
    const downloadSpy = vi.spyOn(proofFile, "downloadText").mockImplementation(() => {});

    act(() =>
      setConnection({
        wallet: { key: "test", name: "Test wallet", apiVersion: "4.0.1" },
        api: {} as never,
        config: {
          indexerUri: "http://127.0.0.1:8088/api/v4/graphql",
          indexerWsUri: "ws://127.0.0.1:8088/api/v4/graphql/ws",
          substrateNodeUri: "ws://127.0.0.1:9944",
          networkId: "undeployed",
        },
        addresses: {
          shielded: "s",
          unshielded: "mn_addr_undeployed1xyz",
          dust: "d",
          coinPublicKey: "aa",
          encryptionPublicKey: "bb",
        },
      }),
    );

    window.location.hash = "#/researcher/answers";
    render(<ResearcherPage settings={settings} />);

    await screen.findByTestId("export-bar");
    // Wait for ledger answers to settle so row 1 is "no" and row 2 is "waiting".
    await screen.findByText(/0 yes, 1 no, 1 waiting, 1 distinct participants/);

    // 1. Default export: CSV, all rows (2 rows).
    fireEvent.click(screen.getByTestId("export-answers"));
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    const [csvText, csvName, csvMime] = downloadSpy.mock.calls[0] ?? [];
    expect(csvName).toMatch(/^telesphoros-answers-glucose-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csvMime).toBe("text/csv;charset=utf-8");
    expect(csvText).toContain(keyA);
    expect(csvText).toContain(keyB);
    expect(csvText).not.toContain(secretA);
    expect(csvText).not.toContain(secretB);
    expect(screen.getByTestId("export-notice").textContent).toContain("Exported 2 row(s)");

    // 2. Switch scope to "answered" and format to "json" (1 row).
    fireEvent.change(screen.getByTestId("export-scope"), { target: { value: "answered" } });
    fireEvent.change(screen.getByTestId("export-format"), { target: { value: "json" } });
    fireEvent.click(screen.getByTestId("export-answers"));
    expect(downloadSpy).toHaveBeenCalledTimes(2);
    const [jsonText, jsonName, jsonMime] = downloadSpy.mock.calls[1] ?? [];
    expect(jsonName).toMatch(/\.json$/);
    expect(jsonMime).toBe("application/json;charset=utf-8");
    const parsed = JSON.parse(jsonText ?? "{}") as { answers: { status: string }[] };
    expect(parsed.answers).toHaveLength(1);
    expect(parsed.answers[0]?.status).toBe("no");
    expect(jsonText).not.toContain(secretA);
    expect(screen.getByTestId("export-notice").textContent).toContain("Exported 1 row(s)");

    // 3. Switch format to "md".
    fireEvent.change(screen.getByTestId("export-format"), { target: { value: "md" } });
    fireEvent.click(screen.getByTestId("export-answers"));
    expect(downloadSpy).toHaveBeenCalledTimes(3);
    const [mdText, mdName, mdMime] = downloadSpy.mock.calls[2] ?? [];
    expect(mdName).toMatch(/\.md$/);
    expect(mdMime).toBe("text/markdown;charset=utf-8");
    expect(mdText).toContain("# Telesphoros Research Answers Export");
    expect(mdText).toContain("| Glucose | >= 140 |");
  });

  it("offers HRDF as a fee payer option for researchers and allows opening requests without a wallet", async () => {
    localStorage.removeItem("telesphoros:payer:researcher");
    const hrdfRes = readSettings({
      VITE_CONTRACT_ADDRESS: "ab".repeat(32),
      VITE_NETWORK_ID: "undeployed",
      VITE_PROVERS: "device,service",
      VITE_PAYERS: "hrdf,own",
      VITE_HRDF_SERVICE: "http://127.0.0.1:8790",
    });
    const hrdfSettings = (hrdfRes.ok ? hrdfRes.settings : null) as Settings;
    const studyBytes = studyIdOf("Glucose") as Uint8Array;
    const studyHex = toHex(studyBytes);

    const v = await vault("researcher");
    await v.put("researcher/secret", new Uint8Array(32).fill(9));

    const fakeLedger = {
      studies: [[studyBytes, { glucoseThreshold: 126n }]],
      researchers: { findPathForLeaf: () => ({ leaf: new Uint8Array(32), path: [] }) },
      requests: { member: () => false },
      answers: { size: () => 0n, member: () => false },
    };
    vi.spyOn(indexer, "readLedger").mockResolvedValue(fakeLedger as never);
    vi.spyOn(callModule, "buildCall").mockResolvedValue("unproven-tx" as never);
    vi.spyOn(proversModule, "openProver").mockResolvedValue({
      prove: async () => new Uint8Array([0xaa]),
      stop: () => {},
    } as never);
    vi.spyOn(callModule, "proveCall").mockResolvedValue("aabb");
    const payHrdfSpy = vi.spyOn(hrdfModule, "payWithHrdf").mockResolvedValue("tx-hrdf-1");
    vi.spyOn(readModule, "waitForLedger").mockResolvedValue(fakeLedger as never);

    window.location.hash = "#/researcher";
    render(<ResearcherPage settings={hrdfSettings} />);

    // Loads without a wallet when HRDF is offered and defaults payer to HRDF.
    await screen.findByTestId("researcher-approved");
    const hrdfBtn = screen.getByRole("radio", { name: "HRDF" }) as HTMLInputElement;
    const ownBtn = screen.getByRole("radio", { name: "My own wallet" }) as HTMLInputElement;
    expect(hrdfBtn.checked).toBe(true);
    expect(ownBtn.checked).toBe(false);

    // Pick a study and open a request paid by HRDF.
    fireEvent.change(screen.getByLabelText("Study"), { target: { value: studyHex } });
    const openBtn = screen.getByRole("button", { name: /Open a request/ }) as HTMLButtonElement;
    expect(openBtn.disabled).toBe(false);
    fireEvent.click(openBtn);

    await screen.findByTestId("request-code");
    expect(payHrdfSpy).toHaveBeenCalledTimes(1);
    expect(payHrdfSpy).toHaveBeenCalledWith("http://127.0.0.1:8790", "aabb");

    // Switching to My own wallet while disconnected disables Open a request and shows wallet connect.
    fireEvent.click(ownBtn);
    expect(ownBtn.checked).toBe(true);
    expect(openBtn.disabled).toBe(true);
    expect(localStorage.getItem("telesphoros:payer:researcher")).toBe("own");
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
