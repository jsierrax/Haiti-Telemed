import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/i18n";
import { PSEUDONYM } from "../test/fixtures";
import PatientPage from "./PatientPage";

const STUDY = Buffer.from("FIU diabetes study".padEnd(32, " ")).toString("hex");
const CODE = `tsr1.${STUDY}.${"cd".repeat(32)}`;
const visit = (id: string, date: string, glucose: number) => ({
  id,
  at: "",
  clinic: "Aquin Community Hospital",
  visit: {
    patient: { syntheticId: "SYN-0001", age: 60, sex: "F", language: "fr" },
    clinic: "Aquin Community Hospital",
    visitDate: date,
    triage: { systolic: 120, diastolic: 80, heartRate: 70, temperatureC: 36.6 },
    labs: { glucose, hemoglobin: 13.6 },
    attachments: { ecg: "", otoscope: "" },
  },
});

type Call = { method: string; url: string; body: unknown };

function backend(state: { active: boolean }) {
  const calls: Call[] = [];
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes("/card"))
        return reply({ patient: "patient1", label: "", patientRef: PSEUDONYM });
      if (url.includes("/visits")) {
        return reply({ visits: [visit("v1", "2026-10-01", 95), visit("v2", "2026-10-20", 152)] });
      }
      if (url.includes("/consents/") && method !== "GET") {
        state.active = method === "POST";
        return reply({
          title: "consent",
          ok: true,
          actions: [],
          knowledge: [],
          public: [],
          txIds: [],
        });
      }
      if (url.includes("/consents")) {
        return reply({
          consents: [
            {
              id: STUDY,
              name: "FIU diabetes study",
              label: "FIU diabetes study",
              glucoseThreshold: 126,
              active: state.active,
            },
          ],
        });
      }
      if (url.includes("/answers")) {
        return reply({
          title: "3. The FIU researcher asks whether Patient SYN-0001 qualifies",
          ok: true,
          actions: ["The researcher read the answer from the ledger: YES, eligible."],
          knowledge: [],
          public: [],
          txIds: [],
        });
      }
      return new Response(JSON.stringify({ error: "no such endpoint" }), { status: 404 });
    }),
  );
  return calls;
}

describe("the patient's page", () => {
  beforeEach(() => act(() => setLang("en")));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    act(() => setLang("en"));
  });

  it("shows the card as a QR code and as text", async () => {
    backend({ active: false });
    render(<PatientPage />);
    expect(await screen.findByRole("img", { name: "QR code of your pseudonym" })).toBeTruthy();
    expect(screen.getByText(PSEUDONYM)).toBeTruthy();
  });

  it("shows the patient's own visits in plain words", async () => {
    backend({ active: false });
    render(<PatientPage />);
    const list = await screen.findByRole("heading", {
      name: "2026-10-20, Aquin Community Hospital",
    });
    const card = list.closest("li");
    expect(card && within(card).getByText("152 mg/dL")).toBeTruthy();
  });

  it("gives and withdraws consent for the study", async () => {
    const state = { active: false };
    const calls = backend(state);
    render(<PatientPage />);
    expect(await screen.findByText("You haven't agreed.")).toBeTruthy();
    expect(
      screen.getByText(/a pseudonym that only works for this study becomes public/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I agree" }));
    expect(await screen.findByText("You agreed to take part.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST" && c.url.includes(`/consents/${STUDY}`))).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "I withdraw" }));
    expect(await screen.findByText("You haven't agreed.")).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE" && c.url.includes(`/consents/${STUDY}`))).toBe(
      true,
    );
  });

  it("explains a wrong request code", async () => {
    backend({ active: true });
    render(<PatientPage />);
    fireEvent.change(await screen.findByLabelText("Request code"), { target: { value: "hello" } });
    expect(screen.getByText("This isn't a request code. It starts with tsr1.")).toBeTruthy();
  });

  it("shows what a request asks and what is shared, and warns without consent", async () => {
    backend({ active: false });
    render(<PatientPage />);
    await screen.findByText("You haven't agreed.");
    fireEvent.change(screen.getByLabelText("Request code"), { target: { value: CODE } });
    expect(screen.getByText("FIU diabetes study", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText(/only yes or no. Not your glucose value/)).toBeTruthy();
    expect(
      screen.getByText(/You haven't agreed to this study: your answer will be refused/),
    ).toBeTruthy();
  });

  it("answers with the visit the patient chooses", async () => {
    const calls = backend({ active: true });
    render(<PatientPage />);
    await screen.findByText("You agreed to take part.");
    fireEvent.change(screen.getByLabelText("Request code"), { target: { value: CODE } });
    const choice = screen.getByRole("radio", { name: "2026-10-01, Aquin Community Hospital" });
    fireEvent.click(choice);
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(await screen.findByRole("heading", { name: "Result" })).toBeTruthy();
    const post = calls.find((c) => c.url.includes("/answers"));
    expect(post?.body).toEqual({ code: CODE, visitId: "v1" });
  });

  it("works in French", async () => {
    backend({ active: false });
    act(() => setLang("fr"));
    render(<PatientPage />);
    expect(await screen.findByRole("heading", { name: "Ma carte" })).toBeTruthy();
    expect(await screen.findByText("Vous n'avez pas accepté.")).toBeTruthy();
    expect(screen.getAllByText("36,6 °C").length).toBeGreaterThan(0);
  });
});
