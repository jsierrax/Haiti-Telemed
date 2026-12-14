import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { setLang } from "./lib/i18n";

/** A backend that is ready but not set up yet. */
const STATUS = {
  notice: "",
  starting: null,
  busy: null,
  network: "simulator",
  contractAddress: null,
  setUp: false,
  lang: "en",
  study: { id: "FIU diabetes study", name: "FIU diabetes study", glucoseThreshold: 126 },
  patients: [
    { key: "patient1", label: "Patient SYN-0001", hasVisit: false, glucose: 152 },
    { key: "patient2", label: "Patient SYN-0002", hasVisit: false, glucose: 94 },
  ],
  history: [],
};

const go = (hash: string) =>
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

describe("navigation", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(STATUS), { status: 200 })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    go("");
    act(() => setLang("en"));
  });

  it("offers every page from the home page", () => {
    go("");
    render(<App />);
    const chooser = screen.getByRole("list", { name: "Choose a page" });
    const links = within(chooser)
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(links).toEqual([
      "#/demo",
      "#/admin",
      "#/clinic",
      "#/patient",
      "#/researcher",
      "#/public",
    ]);
  });

  it("shows the page of the current address, and marks it in the menu", () => {
    render(<App />);
    go("#/clinic");
    expect(screen.getByRole("heading", { level: 1, name: "Clinic" })).toBeTruthy();
    const menu = screen.getByRole("navigation", { name: "Pages" });
    expect(within(menu).getByRole("link", { name: "Clinic" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(within(menu).getByRole("link", { name: "Patient" }).getAttribute("aria-current")).toBe(
      null,
    );
  });

  it("follows the address back and forth", () => {
    render(<App />);
    go("#/researcher");
    expect(screen.getByRole("heading", { level: 1, name: "Researcher" })).toBeTruthy();
    go("#/admin");
    expect(screen.getByRole("heading", { level: 1, name: "Administrator" })).toBeTruthy();
  });

  it("keeps the guided demo at #/demo", async () => {
    go("#/demo");
    render(<App />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Prove it, without showing it." }),
    ).toBeTruthy();
    expect(await screen.findByRole("button", { name: "0. Set up" })).toBeTruthy();
  });

  it("says when a page doesn't exist", () => {
    go("#/nowhere");
    render(<App />);
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
  });

  it("translates the menu and the pages", () => {
    act(() => setLang("fr"));
    go("#/researcher");
    render(<App />);
    const menu = screen.getByRole("navigation", { name: "Pages" });
    expect(within(menu).getByRole("link", { name: "Recherche" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Recherche" })).toBeTruthy();
  });
});
