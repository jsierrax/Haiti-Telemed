import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../lib/lang";
import { addHistory, newHistoryId } from "../history";
import { hrefOf, routeOf, viewOf } from "../router";
import { connectRole, createRole } from "../store";
import { freshVaults, TEST_PASSPHRASE } from "../testVaults";
import { viewFor } from "../views";
import RoleLayout from "./RoleLayout";
import Sidebar from "./Sidebar";
import StatusBar from "./StatusBar";
import TitleBar from "./TitleBar";

const go = async (hash: string) =>
  act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

beforeEach(async () => {
  setLang("en");
  localStorage.removeItem("sidebar");
  await go("#/");
});
afterEach(cleanup);

describe("views in the address", () => {
  it("reads the role and the view, and writes them back", () => {
    expect(routeOf("#/researcher/answers")).toBe("researcher");
    expect(viewOf("#/researcher/answers")).toBe("answers");
    expect(viewOf("#/researcher")).toBe("");
    expect(viewOf("#/researcher/answers?x=1")).toBe("answers");
    expect(hrefOf("clinic", "today")).toBe("#/clinic/today");
    expect(hrefOf("clinic")).toBe("#/clinic");
    expect(hrefOf("home", "today")).toBe("#/");
  });

  it("opens a role's first view when the address names none, or one it doesn't have", () => {
    expect(viewFor("clinic", "")).toBe("stations");
    expect(viewFor("clinic", "answers")).toBe("stations");
    expect(viewFor("researcher", "answers")).toBe("answers");
    expect(viewFor("patient", "activity")).toBe("activity");
  });
});

const layout = () =>
  render(
    <>
      <TitleBar subtitle="Researcher (FIU)" view="Answers" />
      <RoleLayout
        sidebar={
          <Sidebar
            party="researcher"
            counts={{ answers: 4, waiting: 1, activity: 5 }}
            studies={[{ id: "a", name: "FIU diabetes 2026", count: 5 }]}
          />
        }
      >
        <p>the view</p>
      </RoleLayout>
    </>,
  );

describe("Sidebar", () => {
  it("lists only the role's views, with counts, the current one marked", async () => {
    await go("#/researcher/answers");
    layout();
    const nav = screen.getByRole("navigation", { name: "Views" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "#/researcher/new",
      "#/researcher/answers",
      "#/researcher/waiting",
      "#/researcher/files",
      "#/researcher/activity",
    ]);
    expect(within(nav).getByRole("link", { current: "page" }).textContent).toBe("4Answers");
    expect(screen.getByTestId("view-waiting").textContent).toBe("1Waiting");
    expect(screen.getByTestId("view-new").textContent).toBe("New request");
    expect(screen.getByTestId("view-activity").textContent).toBe("Activity5");
    expect(within(nav).getByRole("heading", { name: "In this browser" })).toBeTruthy();
    expect(within(nav).getByText("FIU diabetes 2026")).toBeTruthy();
    // The title bar says where you are.
    expect(screen.getByTestId("page-view").textContent).toBe("Answers");

    await go("#/researcher/files");
    expect(within(nav).getByRole("link", { current: "page" }).textContent).toBe("Proof files");
  });

  it("hides and shows from the title bar, and keeps the choice", () => {
    layout();
    const toggle = screen.getByRole("button", { name: "Hide the sidebar" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.getByTestId("sidebar").hasAttribute("data-hidden")).toBe(true);
    expect(localStorage.getItem("sidebar")).toBe("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Show the sidebar" }));
    expect(screen.getByTestId("sidebar").hasAttribute("data-hidden")).toBe(false);
  });

  it("has no button in the title bar when the page has no sidebar", () => {
    render(<TitleBar subtitle="Connect" />);
    expect(screen.queryByTestId("sidebar-toggle")).toBeNull();
    expect(screen.queryByTestId("page-view")).toBeNull();
  });

  it("speaks French", async () => {
    setLang("fr");
    await go("#/clinic");
    render(<Sidebar party="clinic" />);
    expect(screen.getByRole("navigation", { name: "Vues" })).toBeTruthy();
    expect(screen.getByTestId("view-stations").textContent).toBe("Postes");
    expect(screen.getByTestId("view-new").textContent).toBe("Saisie rapide");
    expect(screen.getByTestId("view-give").textContent).toBe("À remettre");
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe("Postes");
  });
});

describe("StatusBar", () => {
  it("shows the network, the role, its vault and what failed, then the switches", async () => {
    await freshVaults(false);
    render(<StatusBar networkId="undeployed" />);
    const bar = screen.getByRole("contentinfo");
    expect(within(bar).getByTestId("network-pill").textContent).toContain("Devnet");
    expect(within(bar).queryByTestId("vault-open")).toBeNull();
    expect(within(bar).getByRole("switch", { name: "Night mode" })).toBeTruthy();
    expect(within(bar).getByRole("switch", { name: "Electric colours" })).toBeTruthy();

    await act(() => connectRole("clinic", () => createRole("clinic", TEST_PASSPHRASE)));
    expect(within(bar).getByTestId("role-chip").textContent).toContain("Clinic");
    expect(within(bar).getByTestId("vault-open").textContent).toContain("Vault unlocked");
    expect(within(bar).queryByTestId("status-failed")).toBeNull();

    await act(() =>
      addHistory("clinic", {
        id: newHistoryId(),
        circuit: "recordVisit",
        subject: "",
        at: new Date().toISOString(),
        status: "failed",
        txId: null,
        prover: "device",
        payer: "own",
        ms: {},
        bytes: null,
        failure: { kind: "payment", detail: "declined" },
      }),
    );
    const failed = within(bar).getByTestId("status-failed");
    expect(failed.textContent).toBe("1 failed");
    expect(failed.getAttribute("href")).toBe("#/clinic/activity");

    // Back up opens a small form above the bar.
    fireEvent.click(within(bar).getByRole("button", { name: "Download a backup" }));
    expect(within(bar).getByLabelText("Passphrase")).toBeTruthy();
  });
});
