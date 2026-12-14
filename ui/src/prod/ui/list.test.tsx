import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../lib/lang";
import Chip from "./Chip";
import { DetailPanel, DetailSection, PropertyTiles, ViewLayout } from "./DetailPanel";
import Disclosure from "./Disclosure";
import { AddRow, ItemRow, ItemSection, ViewHead } from "./ItemList";
import Timeline from "./Timeline";

beforeEach(() => setLang("en"));
afterEach(cleanup);

describe("ItemSection and ItemRow", () => {
  it("groups rows under a title that folds them, each row's state in words and by its ring", () => {
    const onSelect = vi.fn();
    const onRetry = vi.fn();
    render(
      <ItemSection title="Morning" count={2} aside="2 yes · 1 no">
        <ItemRow
          state="done"
          title="AQ-0412 · 62 F"
          stateText="on the ledger"
          chips={<Chip icon="clock">09:41</Chip>}
          end={<Chip kind="ledger">On the ledger</Chip>}
          selected
          onSelect={onSelect}
        />
        <ItemRow
          state="failed"
          title="AQ-0413 · 47 M"
          stateText="failed"
          end={
            <button type="button" onClick={onRetry}>
              Retry
            </button>
          }
        />
        <AddRow onAdd={() => {}}>New visit</AddRow>
      </ItemSection>,
    );
    const toggle = screen.getByRole("button", { name: /Morning/ });
    expect(toggle.textContent).toBe("Morning2");
    expect(screen.getByText("2 yes · 1 no")).toBeTruthy();
    const rows = screen.getAllByTestId("item-row");
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual(["done", "failed"]);

    const first = within(rows[0] as HTMLElement).getByRole("button", { name: /AQ-0412/ });
    expect(first.textContent).toContain(": on the ledger");
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(first.getAttribute("aria-controls")).toBe("detail-panel");
    fireEvent.click(first);
    expect(onSelect).toHaveBeenCalledOnce();
    // Retry is its own button, not inside the row's.
    fireEvent.click(within(rows[1] as HTMLElement).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "New visit" })).toBeTruthy();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(rows[0]?.parentElement?.hidden).toBe(true);
    expect(screen.queryByRole("button", { name: /AQ-0412/ })).toBeNull();
  });

  it("marks the ledger chip apart from the plain ones", () => {
    render(
      <>
        <Chip>15:38</Chip>
        <Chip kind="ledger">On the ledger</Chip>
        <Chip kind="failed">Payment failed</Chip>
        <Chip mono kind="box">
          94fe8d224b…
        </Chip>
      </>,
    );
    expect(screen.getByText("On the ledger").getAttribute("data-chip")).toBe("ledger");
    expect(screen.getByText("Payment failed").getAttribute("data-chip")).toBe("failed");
    expect(screen.getByText("94fe8d224b…").className).toContain("chip--mono");
  });

  it("heads a view with one title", () => {
    render(<ViewHead icon={null} title="Today" lede="Visits recorded today." />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Today");
  });
});

describe("DetailPanel", () => {
  it("shows the chosen row's details beside the list, and closes with its button or Escape", () => {
    const onClose = vi.fn();
    render(
      <ViewLayout
        panel={
          <DetailPanel title="Visit AQ-0412" subtitle="24 Nov 2026" onClose={onClose} focusOnOpen>
            <DetailSection title="Properties">
              <PropertyTiles
                items={[
                  {
                    key: "s",
                    icon: "shield-check",
                    label: "Status",
                    value: "On the ledger",
                    strong: true,
                  },
                  { key: "p", icon: "stamp", label: "Paid by", value: "HRDF · 23 s" },
                ]}
              />
            </DetailSection>
          </DetailPanel>
        }
      >
        <p>the list</p>
      </ViewLayout>,
    );
    const panel = screen.getByRole("complementary", { name: /Visit AQ-0412/ });
    expect(document.activeElement).toBe(within(panel).getByRole("heading", { level: 2 }));
    expect(within(panel).getByRole("region", { name: "Properties" })).toBeTruthy();
    expect(within(panel).getByText("Paid by").nextSibling?.textContent).toBe("HRDF · 23 s");
    fireEvent.click(within(panel).getByRole("button", { name: "Close the details" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("speaks French", () => {
    setLang("fr");
    render(
      <DetailPanel title="Consultation" onClose={() => {}}>
        <p>x</p>
      </DetailPanel>,
    );
    expect(screen.getByRole("button", { name: "Fermer les détails" })).toBeTruthy();
  });
});

describe("Timeline", () => {
  it("shows each stage down the panel, how long it took, and announces the one running", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    render(
      <Timeline
        label="Stages"
        steps={[
          { key: "b", label: "Built", state: "done", detail: "in this page", ms: 900 },
          {
            key: "p",
            label: "Proving",
            state: "active",
            detail: "on this device",
            startedAt: 4_000,
          },
          { key: "y", label: "Paid", state: "todo", detail: "HRDF's service" },
        ]}
      />,
    );
    const steps = screen.getAllByRole("listitem");
    expect(steps.map((s) => s.getAttribute("data-state"))).toEqual(["done", "active", "todo"]);
    expect(steps[0]?.textContent).toContain("in this page");
    expect(steps[0]?.textContent).toContain("0.9 s");
    expect(steps[1]?.textContent).toContain("6 s");
    expect(screen.getByRole("status").textContent).toBe("Proving: in progress");
    vi.useRealTimers();
  });
});

describe("Disclosure", () => {
  const items = {
    publicItems: [{ label: "Salted commitment", value: "3f1a9c07" }],
    privateItems: [{ label: "The record", value: "13 values" }],
  };

  it("says what went public, with copy, and what stayed here, never sent", () => {
    render(<Disclosure {...items} transaction={{ id: "00aa", bytes: 5120, hex: "beef" }} />);
    const pub = screen.getByRole("region", { name: "What went public" });
    expect(within(pub).getByText("3f1a9c07")).toBeTruthy();
    expect(within(pub).getByRole("button", { name: "Copy Salted commitment" })).toBeTruthy();
    const priv = screen.getByRole("region", { name: "What stayed here" });
    expect(within(priv).getByText("never sent")).toBeTruthy();
    // The transaction is folded until opened.
    const tx = screen.getByTestId("transaction");
    expect(tx.hasAttribute("open")).toBe(false);
    expect(within(tx).getByText("5,120 bytes")).toBeTruthy();
  });

  it("before the action, in French: what will go public", () => {
    setLang("fr");
    render(<Disclosure {...items} future />);
    expect(screen.getByRole("region", { name: "Ce qui deviendra public" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Ce qui restera ici" })).toBeTruthy();
    expect(screen.getByText("jamais envoyé")).toBeTruthy();
    expect(screen.queryByTestId("transaction")).toBeNull();
  });
});
