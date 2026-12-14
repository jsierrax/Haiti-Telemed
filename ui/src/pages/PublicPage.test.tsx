import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/i18n";
import PublicPage from "./PublicPage";

const VIEW = {
  lang: "en",
  patient: "Patient SYN-0001",
  patientRef: "Patient SYN-0001",
  public: {
    network: "simulator",
    contractAddress: "ab".repeat(32),
    bytes: 2600,
    admin: "90".repeat(32),
    clinics: { count: 2 },
    visits: { count: 1, root: "1" },
    studies: [{ id: "46".repeat(32), name: "FIU diabetes study", glucoseThreshold: 126 }],
    consents: [],
    answers: [],
    rawStateHex: "00",
  },
  researcher: [],
  clinic: null,
  tamper: null,
};

function backend(setUp: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input);
      if (url.startsWith("/api/status")) {
        return new Response(
          JSON.stringify({
            setUp,
            patients: [
              { key: "patient1", label: "Patient SYN-0001", hasVisit: false, glucose: 152 },
              { key: "patient2", label: "Patient SYN-0002", hasVisit: false, glucose: 94 },
            ],
            history: [],
          }),
        );
      }
      if (url.startsWith("/api/view")) return new Response(JSON.stringify(VIEW));
      return new Response("{}", { status: 404 });
    }),
  );
}

describe("the public view", () => {
  beforeEach(() => act(() => setLang("en")));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    act(() => setLang("en"));
  });

  it("says to set up the demo first", async () => {
    backend(false);
    render(<PublicPage />);
    expect(await screen.findByText("Set up the demo first.")).toBeTruthy();
  });

  it("shows what anyone can read on the ledger", async () => {
    backend(true);
    render(<PublicPage />);
    expect(await screen.findByText(/full public state: 2600 bytes/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Patient SYN-0002" })).toBeTruthy();
  });

  it("works in French", async () => {
    backend(true);
    act(() => setLang("fr"));
    render(<PublicPage />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Ce que voit un attaquant" }),
    ).toBeTruthy();
    expect(await screen.findByText(/2600 octets/)).toBeTruthy();
  });
});
