import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../lib/lang";
import { currentSet, SET_KEY, setThemeSet } from "../themeSet";
import StateRing from "../ui/StateRing";
import SetToggle from "./SetToggle";

beforeEach(() => {
  setLang("en");
  setThemeSet("mono");
});
afterEach(cleanup);

describe("SetToggle", () => {
  it("switches between Mono and Electric, and keeps the pick", () => {
    render(<SetToggle />);
    const toggle = screen.getByRole("switch", { name: "Electric colours" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.textContent).toBe("Mono");
    fireEvent.click(toggle);
    expect(currentSet()).toBe("electric");
    expect(document.documentElement.dataset.set).toBe("electric");
    expect(localStorage.getItem(SET_KEY)).toBe("electric");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.textContent).toBe("Electric");
    fireEvent.click(toggle);
    expect(document.documentElement.dataset.set).toBeUndefined();
    expect(localStorage.getItem(SET_KEY)).toBe("mono");
  });

  it("speaks French", () => {
    setLang("fr");
    render(<SetToggle />);
    const toggle = screen.getByRole("switch", { name: "Couleurs Electric" });
    expect(toggle.getAttribute("title")).toBe("Passer à Electric : le bleu Midnight comme accent");
  });
});

describe("StateRing", () => {
  it("tells each state by its shape: a tick, a cross, an arc or nothing", () => {
    const { container } = render(
      <>
        <StateRing state="done" />
        <StateRing state="failed" />
        <StateRing state="active" />
        <StateRing state="todo" />
      </>,
    );
    const rings = [...container.querySelectorAll("[data-ring]")];
    expect(rings.map((r) => r.getAttribute("data-ring"))).toEqual([
      "done",
      "failed",
      "active",
      "todo",
    ]);
    expect(rings.map((r) => r.querySelectorAll("path").length)).toEqual([1, 1, 0, 0]);
    // Decorative: the text beside a ring says the state.
    expect(rings.every((r) => r.getAttribute("aria-hidden") === "true")).toBe(true);
  });
});
