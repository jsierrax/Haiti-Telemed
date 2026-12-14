import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import LangToggle from "../components/LangToggle";
import { currentLang, KEYS, setLang, translate } from "./i18n";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("English and French", () => {
  afterEach(() => {
    cleanup();
    act(() => setLang("en"));
  });

  it("uses the same {values} in both languages", () => {
    for (const key of KEYS) {
      expect(placeholders(translate("fr", key)), key).toEqual(placeholders(translate("en", key)));
    }
  });

  it("fills in values and writes numbers the reader's way", () => {
    expect(translate("en", "demo.glucose", { value: 152 })).toBe("glucose 152");
    expect(translate("fr", "demo.glucose", { value: 152 })).toBe("glycémie 152");
    expect(translate("fr", "view.tamper.real", { value: 36.5 })).toBe(
      "Dossier réel, glycémie 36,5 :",
    );
  });

  it("switches language with the button, saves it and sets <html lang>", () => {
    act(() => setLang("en"));
    render(<LangToggle />);
    const button = screen.getByRole("button", { name: "Passer en français" });
    expect(button.textContent).toBe("FR");
    expect(button.getAttribute("lang")).toBe("fr");

    fireEvent.click(button);
    expect(currentLang()).toBe("fr");
    expect(document.documentElement.lang).toBe("fr");
    expect(localStorage.getItem("lang")).toBe("fr");
    expect(screen.getByRole("button", { name: "Switch to English" }).textContent).toBe("EN");
  });
});
