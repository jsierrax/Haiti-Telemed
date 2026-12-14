import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/i18n";
import AdminPage from "./AdminPage";

const STUDY = Buffer.from("FIU diabetes study".padEnd(32, " ")).toString("hex");
const OK = { title: "done", ok: true, actions: [], knowledge: [], public: [], txIds: [] };

function backend(options: { setUp: boolean; refuse?: { field: string; problem: string } }) {
  const posts: { url: string; body: unknown }[] = [];
  const clinics = [
    { id: "a1".repeat(32), name: "Aquin Community Hospital", at: "", onLedger: true },
  ];
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        posts.push({ url, body: JSON.parse(String(init.body)) });
        if (options.refuse) return reply({ error: "refused", ...options.refuse }, 422);
        return reply(OK);
      }
      if (url.startsWith("/api/status"))
        return reply({ setUp: options.setUp, patients: [], history: [] });
      if (url.startsWith("/api/admin/clinics"))
        return reply({ clinics: options.setUp ? clinics : [] });
      if (url.startsWith("/api/researcher/studies")) {
        return reply({
          studies: [
            {
              id: STUDY,
              name: "FIU diabetes study",
              label: "FIU diabetes study",
              glucoseThreshold: 126,
            },
          ],
          activeConsents: 0,
        });
      }
      return reply({}, 404);
    }),
  );
  return posts;
}

describe("the administrator's page", () => {
  beforeEach(() => act(() => setLang("en")));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    act(() => setLang("en"));
  });

  it("offers to set up the demo when it isn't", async () => {
    const posts = backend({ setUp: false });
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up the demo" }));
    await screen.findByText("done");
    expect(posts[0]?.url).toBe("/api/setup?lang=en");
  });

  it("lists the register and registers a clinic by its ID, saying what becomes public", async () => {
    const posts = backend({ setUp: true });
    render(<AdminPage />);
    expect(await screen.findByRole("cell", { name: "Aquin Community Hospital" })).toBeTruthy();
    expect(screen.getByText(/the clinic's ID, a hash of its secret. Not its name./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Clinique de Saint-Louis" },
    });
    fireEvent.change(screen.getByLabelText("Clinic ID"), { target: { value: "3C".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    await screen.findByText("done");
    expect(posts[0]).toEqual({
      url: "/api/admin/clinics?lang=en",
      body: { clinicId: "3C".repeat(32), name: "Clinique de Saint-Louis" },
    });
  });

  it("refuses a malformed clinic ID before sending it", async () => {
    const posts = backend({ setUp: true });
    render(<AdminPage />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "X" } });
    fireEvent.change(screen.getByLabelText("Clinic ID"), { target: { value: "not an id" } });
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByText("Not valid.")).toBeTruthy();
    expect(screen.getByLabelText("Clinic ID").getAttribute("aria-invalid")).toBe("true");
    expect(posts).toEqual([]);
  });

  it("shows the backend's refusal of a duplicate clinic on its field", async () => {
    backend({ setUp: true, refuse: { field: "clinicId", problem: "duplicate" } });
    render(<AdminPage />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Again" } });
    fireEvent.change(screen.getByLabelText("Clinic ID"), { target: { value: "a1".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByText("Already registered.")).toBeTruthy();
  });

  it("opens a study, and checks its name and threshold first", async () => {
    const posts = backend({ setUp: true });
    render(<AdminPage />);
    fireEvent.change(await screen.findByLabelText("Study name"), {
      target: { value: "x".repeat(33) },
    });
    fireEvent.change(screen.getByLabelText("Eligible if glucose ≥ (mg/dL)"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Open the study" }));
    expect(await screen.findByText("Too long.")).toBeTruthy();
    expect(screen.getByText("Must be between 1 and 65535.")).toBeTruthy();
    expect(posts).toEqual([]);

    fireEvent.change(screen.getByLabelText("Study name"), {
      target: { value: "Hypertension study" },
    });
    fireEvent.change(screen.getByLabelText("Eligible if glucose ≥ (mg/dL)"), {
      target: { value: "140" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Open the study" }));
    await screen.findByText("done");
    expect(posts[0]?.body).toEqual({ name: "Hypertension study", glucoseThreshold: 140 });
  });

  it("works in French", async () => {
    backend({ setUp: true });
    act(() => setLang("fr"));
    render(<AdminPage />);
    expect(await screen.findByRole("heading", { name: "Enregistrer une clinique" })).toBeTruthy();
    expect(
      screen.getByText(/l'identifiant de la clinique, un hachage de son secret. Pas son nom./),
    ).toBeTruthy();
  });
});
