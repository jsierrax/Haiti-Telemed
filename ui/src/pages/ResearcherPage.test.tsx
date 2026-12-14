import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/i18n";
import ResearcherPage from "./ResearcherPage";

const STUDY = Buffer.from("FIU diabetes study".padEnd(32, " ")).toString("hex");
const NEW_CODE = `tsr1.${STUDY}.${"ef".repeat(32)}`;
const request = (key: string, answer: { eligible: boolean; participant: string } | null) => ({
  requestKey: key.repeat(32),
  code: `tsr1.${STUDY}.${key.repeat(32)}`,
  study: STUDY,
  at: "2026-11-01T10:00:00.000Z",
  answer,
});

function backend() {
  const posts: unknown[] = [];
  const requests = [
    request("a1", null),
    request("b2", { eligible: true, participant: "11".repeat(32) }),
    request("c3", { eligible: false, participant: "22".repeat(32) }),
    request("d4", { eligible: true, participant: "11".repeat(32) }),
  ];
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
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
          activeConsents: 3,
        });
      }
      if (url.startsWith("/api/researcher/requests") && init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        requests.unshift(request("ef", null));
        return reply({ code: NEW_CODE, requestKey: "ef".repeat(32), at: "" });
      }
      if (url.startsWith("/api/researcher/requests")) return reply({ requests });
      return new Response("{}", { status: 404 });
    }),
  );
  return posts;
}

describe("the researcher's page", () => {
  beforeEach(() => act(() => setLang("en")));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    act(() => setLang("en"));
  });

  it("lists the studies and a single total of consents, saying why", async () => {
    backend();
    render(<ResearcherPage />);
    // Wait on text first: role queries are slow in jsdom, and this is the file's first test.
    expect(
      await screen.findByText(/for all studies together: 3\. The ledger can't tell which study/),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "FIU diabetes study" })).toBeTruthy();
  });

  it("creates a request and shows its code as a QR code and as text", async () => {
    const posts = backend();
    render(<ResearcherPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Create a request" }));
    expect(await screen.findByRole("img", { name: "QR code of the request" })).toBeTruthy();
    expect(screen.getByText(NEW_CODE)).toBeTruthy();
    expect(posts).toEqual([{ study: STUDY }]);
  });

  it("reads waiting, yes and no, and counts each participant once", async () => {
    backend();
    render(<ResearcherPage />);
    expect(await screen.findAllByText("waiting")).toHaveLength(1);
    expect(screen.getAllByText("yes")).toHaveLength(2);
    expect(screen.getAllByText("no")).toHaveLength(1);
    expect(screen.getByText(/2 yes, 1 no, 1 waiting, 2 distinct participants/)).toBeTruthy();
    expect(
      screen.getByText(/either the patient hasn't answered, or their device refused/),
    ).toBeTruthy();
  });

  it("has nowhere to type a patient's name, ID or values", async () => {
    backend();
    render(<ResearcherPage />);
    await screen.findByRole("button", { name: "Create a request" });
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
  });

  it("works in French", async () => {
    backend();
    act(() => setLang("fr"));
    render(<ResearcherPage />);
    expect(await screen.findByRole("button", { name: "Créer une demande" })).toBeTruthy();
    expect(
      await screen.findByText(/2 oui, 1 non, 1 en attente, 2 personnes participantes distinctes/),
    ).toBeTruthy();
    expect(screen.getByText("FIU diabetes study :", { exact: false })).toBeTruthy();
  });
});
