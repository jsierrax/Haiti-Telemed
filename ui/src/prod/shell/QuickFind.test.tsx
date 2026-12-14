import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../lib/lang";
import { addHistory, newHistoryId } from "../history";
import { connectRole, createRole, lockRole, vault } from "../store";
import { freshVaults, TEST_PASSPHRASE } from "../testVaults";
import ActivityList from "../ui/ActivityList";
import QuickFind, { type Found, search } from "./QuickFind";

const go = async (hash: string) =>
  act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

beforeEach(async () => {
  setLang("en");
  await freshVaults(false);
  await go("#/");
});
afterEach(() => {
  cleanup();
  lockRole();
});

describe("search", () => {
  const entries: Found[] = [
    { key: "a", label: "AQ-0412 · 62 F", detail: "All visits · 2026-11-24", href: "#/clinic/all" },
    {
      key: "b",
      label: "Satellite clinic 2",
      detail: "Clinics",
      href: "#/admin/clinics",
      extra: "4171d2f2",
    },
  ];
  it("finds entries with every word typed, in any case, also in their full ID", () => {
    expect(search(entries, "")).toHaveLength(2);
    expect(search(entries, "aq-0412").map((e) => e.key)).toEqual(["a"]);
    expect(search(entries, "clinic 2").map((e) => e.key)).toEqual(["b"]);
    expect(search(entries, "4171D2")).toHaveLength(1);
    expect(search(entries, "nothing here")).toHaveLength(0);
  });
});

describe("QuickFind", () => {
  it("opens with Ctrl+K on the role's own page, finds its entries and opens their view", async () => {
    await act(() => connectRole("clinic", () => createRole("clinic", TEST_PASSPHRASE)));
    await (await vault("clinic")).put("clinic/visits", [
      {
        salt: "aa".repeat(32),
        visit: { visitDate: "2026-11-24", patient: { syntheticId: "AQ-0412", age: 62, sex: "F" } },
      },
    ]);
    await addHistory("clinic", {
      id: newHistoryId(),
      circuit: "recordVisit",
      subject: "AQ-0412",
      at: new Date().toISOString(),
      status: "landed",
      txId: "00ab",
      prover: "device",
      payer: "own",
      ms: {},
      bytes: 100,
    });
    render(<QuickFind />);
    // Not on another page: only on the clinic's own.
    expect(screen.queryByTestId("quick-find")).toBeNull();
    await go("#/clinic/new");
    expect(screen.getByTestId("quick-find").textContent).toContain("Find");

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Quick Find" });
    const box = within(dialog).getByRole("combobox");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "aq-0412" } });
    await waitFor(() => expect(within(dialog).getAllByRole("option")).toHaveLength(2));
    const options = within(dialog).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "AQ-0412 · 62 FAll visits · 2026-11-24",
      expect.stringContaining("Visit recorded · AQ-0412"),
    ]);
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(window.location.hash).toBe("#/clinic/all");
    expect(screen.queryByRole("dialog")).toBeNull();

    // Escape closes it; with nothing found, it says so.
    fireEvent.click(screen.getByTestId("quick-find"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing found in this browser.")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("speaks French", async () => {
    setLang("fr");
    await act(() => connectRole("researcher", () => createRole("researcher", TEST_PASSPHRASE)));
    await go("#/researcher");
    render(<QuickFind />);
    fireEvent.click(screen.getByTestId("quick-find"));
    const dialog = screen.getByRole("dialog", { name: "Recherche rapide" });
    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "réponses" } });
    expect(within(dialog).getByRole("option").textContent).toBe("RéponsesVue");
  });
});

describe("ActivityList", () => {
  it("shows each event with its icon, what it was about, when, and Retry for a failure", () => {
    let retried = false;
    render(
      <ActivityList
        title="Recent activity"
        empty="Nothing yet."
        items={[
          {
            id: "1",
            status: "danger",
            statusText: "failed",
            label: "Study opened",
            subject: "FIU diabetes 2026",
            icon: "file-text",
            day: "24 Nov",
            time: "15:38",
            onRetry: () => {
              retried = true;
            },
          },
          {
            id: "2",
            status: "success",
            statusText: "on the ledger",
            label: "Clinic registered",
            time: "15:20",
            ms: 23_000,
          },
        ]}
      />,
    );
    const feed = screen.getByRole("region", { name: "Recent activity" });
    expect(within(feed).getByText("1 failed")).toBeTruthy();
    const [first, second] = within(feed).getAllByTestId("activity-row");
    expect(first?.textContent).toContain("FIU diabetes 2026 · 24 Nov 15:38");
    expect(first?.querySelector("[data-icon]")?.getAttribute("data-icon")).toBe("file-text");
    fireEvent.click(within(first as HTMLElement).getByRole("button", { name: /Retry/ }));
    expect(retried).toBe(true);
    expect(second?.textContent).toContain("15:20 · 23\u00a0s");
    expect(within(second as HTMLElement).queryByRole("button")).toBeNull();
  });
});
