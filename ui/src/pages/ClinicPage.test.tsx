import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/i18n";
import { EXAMPLE_VISIT, PSEUDONYM, VISIT_FIELDS } from "../test/fixtures";
import ClinicPage from "./ClinicPage";

type Call = { method: string; url: string; body: unknown };

/** A backend that answers the clinic page's requests, and records them. */
function backend(options: { refuse?: { field: string; problem: string } } = {}) {
  const calls: Call[] = [];
  const visits: unknown[] = [];
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.startsWith("/api/status"))
      return reply(200, { setUp: true, patients: [], history: [] });
    if (url.startsWith("/api/visit-fields")) return reply(200, VISIT_FIELDS);
    if (url.match(/\/api\/clinic\/\w+\/identity/)) {
      return reply(200, {
        clinic: "hospital",
        label: "",
        clinicId: "c1".repeat(32),
        registered: true,
      });
    }
    if (url.startsWith("/api/clinic/example")) return reply(200, EXAMPLE_VISIT);
    if (url.match(/\/api\/patient\/patient1\/card/)) {
      return reply(200, { patient: "patient1", label: "Patient SYN-0001", patientRef: PSEUDONYM });
    }
    if (url.match(/\/api\/clinic\/\w+\/visits/) && method === "POST") {
      if (options.refuse) return reply(422, { error: "refused", ...options.refuse });
      visits.push({
        id: "v1",
        at: "",
        visitDate: "2026-10-20",
        localId: "SYN-0042",
        patient: "Patient SYN-0001",
        patientRef: PSEUDONYM,
        commitment: "cc".repeat(32),
        onLedger: true,
        glucose: 640,
        systolic: 128,
        diastolic: 82,
      });
      return reply(200, {
        report: {
          step: "record-visit",
          title: "1. Aquin Community Hospital records a visit for Patient SYN-0001",
          ok: true,
          actions: ["Only the salted commitment cccccccccc… went on-chain."],
          knowledge: [],
          public: [],
          txIds: [],
          seq: 0,
        },
        visit: { id: "v1", commitment: "cc".repeat(32) },
      });
    }
    if (url.match(/\/api\/clinic\/\w+\/visits/)) return reply(200, { visits });
    return reply(404, { error: "no such endpoint" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const fill = async () => {
  await screen.findByLabelText(/Glucose/);
  fireEvent.click(await screen.findByRole("button", { name: "Fill with an example visit" }));
  fireEvent.click(screen.getByRole("button", { name: "Patient SYN-0001" }));
  await screen.findByDisplayValue(PSEUDONYM);
  await screen.findByDisplayValue("SYN-0042");
};

describe("the clinic's page", () => {
  beforeEach(() => act(() => setLang("en")));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    act(() => setLang("en"));
  });

  it("shows the clinic's ID and whether it's registered", async () => {
    backend();
    render(<ClinicPage />);
    expect(await screen.findByText(/registered on the ledger/)).toBeTruthy();
  });

  it("refuses an empty visit and links each error to its field", async () => {
    backend();
    render(<ClinicPage />);
    // The form's fields come from the backend; the button works once they're there.
    await screen.findByLabelText(/Glucose/);
    fireEvent.click(screen.getByRole("button", { name: "Check the visit" }));
    expect(await screen.findByText("18 fields to correct.")).toBeTruthy();
    const glucose = screen.getByLabelText(/Glucose/);
    expect(glucose.getAttribute("aria-invalid")).toBe("true");
    const error = document.getElementById(glucose.getAttribute("aria-describedby") ?? "");
    expect(error?.textContent).toBe("Required.");
  });

  it("explains a value with too many decimals", async () => {
    backend();
    render(<ClinicPage />);
    await fill();
    fireEvent.change(screen.getByLabelText(/Temperature/), { target: { value: "36.65" } });
    fireEvent.click(screen.getByRole("button", { name: "Check the visit" }));
    expect(await screen.findByText("Too many decimals: at most 1.")).toBeTruthy();
  });

  it("reviews, warns, says what becomes public, and records exactly what was typed", async () => {
    const calls = backend();
    render(<ClinicPage />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Check the visit" }));

    expect(
      await screen.findByRole("heading", { name: "Check the visit before recording it" }),
    ).toBeTruthy();
    expect(screen.getByText("1.25 mg/dL")).toBeTruthy();
    const warnings = screen.getByRole("list", { name: "Values to check" });
    expect(
      within(warnings).getByText(/Glucose is unusual \(usually 20 to 600 mg\/dL\)/),
    ).toBeTruthy();
    expect(
      screen.getByText(/one salted commitment, hiding the clinic, the patient and every value/),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Record the visit" }));
    expect(await screen.findByRole("heading", { name: "Visit recorded" })).toBeTruthy();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("/api/clinic/hospital/visits?lang=en");
    expect(post?.body).toEqual({
      patientRef: PSEUDONYM,
      visit: { ...EXAMPLE_VISIT, visitDate: expect.any(String) },
    });
    expect(await screen.findByRole("cell", { name: "SYN-0042" })).toBeTruthy();
  });

  it("goes back to the field the backend refuses", async () => {
    backend({ refuse: { field: "oxygen", problem: "outOfRange" } });
    render(<ClinicPage />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Check the visit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Record the visit" }));
    expect(await screen.findByText("Must be between 0 and 100.")).toBeTruthy();
    expect(screen.getByLabelText(/Oxygen/).getAttribute("aria-invalid")).toBe("true");
  });

  it("works in French, with decimal commas", async () => {
    backend();
    act(() => setLang("fr"));
    render(<ClinicPage />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Remplir avec une consultation d'exemple" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Patient SYN-0001" }));
    await screen.findByDisplayValue("SYN-0042");
    fireEvent.click(screen.getByRole("button", { name: "Vérifier la consultation" }));
    expect(await screen.findByText("1,25 mg/dL")).toBeTruthy();
    expect(screen.getByText(/Glycémie est inhabituel/)).toBeTruthy();
  });
});
