import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeQrPayload } from "../../components/QrCode";
import { setLang } from "../../lib/lang";
import { parseQrPayload } from "../qrRouter";
import ActivityList from "./ActivityList";
import CodeView, { tokenize } from "./CodeView";
import CopyButton from "./CopyButton";
import DropZone from "./DropZone";
import FieldRows from "./FieldRows";
import Inspector from "./Inspector";
import PrimaryButton from "./PrimaryButton";
import QrTile from "./QrTile";
import SecretField, { masked } from "./SecretField";
import Segmented from "./Segmented";
import StatusPill from "./StatusPill";
import Stepper from "./Stepper";
import ValidationFooter from "./ValidationFooter";

beforeEach(() => setLang("en"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("FieldRows", () => {
  it("shows each label with its value, data in the monospace font", () => {
    render(
      <FieldRows
        label="The clinic"
        rows={[
          { label: "Site", value: "Satellite clinic 2" },
          { label: "Clinic ID", value: "30e3405e", mono: true, testId: "id" },
        ]}
      />,
    );
    const list = screen.getByLabelText("The clinic");
    expect(within(list).getByText("Site").nextElementSibling?.textContent).toBe(
      "Satellite clinic 2",
    );
    expect(screen.getByTestId("id").className).toBe("mono");
  });
});

describe("SecretField and CopyButton", () => {
  it("masks the secret until asked, and copies it whole", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<SecretField value={"ab".repeat(32)} label="the secret" />);
    expect(screen.getByTestId("secret-value").textContent).toBe(masked("ab".repeat(32)));
    expect(masked("ab".repeat(32))).toBe(`ababab${"•".repeat(18)}`);
    const show = screen.getByRole("button", { name: "Show the secret" });
    fireEvent.click(show);
    expect(show.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("secret-value").textContent).toBe("ab".repeat(32));
    fireEvent.click(screen.getByRole("button", { name: "Copy the secret" }));
    expect(writeText).toHaveBeenCalledWith("ab".repeat(32));
    expect(await screen.findByText("Copied")).toBeTruthy();
  });

  it("says 'Copy' in French", () => {
    act(() => setLang("fr"));
    render(<CopyButton text="x" />);
    expect(screen.getByRole("button", { name: "Copier" })).toBeTruthy();
  });
});

describe("Segmented", () => {
  it("is one choice among several, on real radio buttons, with the chosen one's hint", () => {
    const onChange = vi.fn();
    render(
      <Segmented
        name="payer"
        label="Who pays the fee?"
        value="hrdf"
        onChange={onChange}
        options={[
          { value: "hrdf", label: "HRDF", hint: "Nothing links your actions." },
          { value: "researcher", label: "The researcher", disabled: true },
          { value: "own", label: "My own wallet" },
        ]}
      />,
    );
    const group = screen.getByRole("group", { name: "Who pays the fee?" });
    expect((within(group).getByRole("radio", { name: "HRDF" }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect(
      (within(group).getByRole("radio", { name: "The researcher" }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(screen.getByText("Nothing links your actions.")).toBeTruthy();
    fireEvent.click(within(group).getByRole("radio", { name: "My own wallet" }));
    expect(onChange).toHaveBeenLastCalledWith("own");
  });
});

describe("PrimaryButton", () => {
  it("presses with Ctrl+Enter or Cmd+Enter while enabled, and not when disabled", () => {
    const onPress = vi.fn();
    const { rerender } = render(<PrimaryButton onPress={onPress}>Record the visit</PrimaryButton>);
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onPress).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Record the visit" }));
    expect(onPress).toHaveBeenCalledTimes(3);
    rerender(
      <PrimaryButton onPress={onPress} disabled>
        Record the visit
      </PrimaryButton>,
    );
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(onPress).toHaveBeenCalledTimes(3);
    expect(screen.getByText("to send", { exact: false })).toBeTruthy();
  });
});

describe("ValidationFooter and StatusPill", () => {
  it("marks good and bad with a sign or a shape, not only a colour", () => {
    render(
      <>
        <ValidationFooter ok text="Valid visit" aside="13 values" />
        <ValidationFooter ok={false} text="Not a request code" />
        <StatusPill kind="danger">failed</StatusPill>
      </>,
    );
    const [good, bad] = screen.getAllByRole("status");
    expect(good?.textContent).toBe("✓ Valid visit13 values");
    expect(bad?.textContent).toBe("✕ Not a request code");
    // The chip's state is its ring's shape, beside the word.
    const chip = screen.getByText("failed", { exact: false });
    expect(chip.textContent).toBe(" failed");
    expect(chip.querySelector("[data-ring]")?.getAttribute("data-ring")).toBe("failed");
  });
});

describe("Stepper", () => {
  it("shows each stage's state, who did it and how long, and announces the one in progress", () => {
    render(
      <Stepper
        label="Recording the visit"
        steps={[
          { key: "build", label: "Built", state: "done", detail: "in this page", ms: 900 },
          { key: "prove", label: "Proved", state: "done", detail: "on this device", ms: 146_000 },
          { key: "pay", label: "Paid", state: "active", detail: "HRDF", startedAt: Date.now() },
          { key: "ledger", label: "On the ledger", state: "todo" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Recording the visit" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((i) => i.dataset.state)).toEqual(["done", "done", "active", "todo"]);
    expect(items[1]?.textContent).toContain("on this device · 146\u00a0s");
    expect(screen.getByRole("status").textContent).toBe("Paid: in progress");
  });

  it("names a failed stage, in French", () => {
    act(() => setLang("fr"));
    render(
      <Stepper
        label="x"
        steps={[{ key: "pay", label: "Payé", state: "failed", detail: "HRDF" }]}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Payé : échoué");
  });
});

describe("Inspector", () => {
  it("has public, private and transaction tabs, moved with the arrow keys", () => {
    render(
      <Inspector
        publicItems={[{ label: "Commitment", value: "3f1a" }]}
        privateItems={[{ label: "Salt", value: "never sent" }]}
        transaction={{ id: "00ab", bytes: 9150, hex: "00ab" }}
      />,
    );
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Public", "Private", "Transaction"]);
    expect(screen.getByRole("tabpanel").textContent).toContain("Commitment3f1a");
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: "ArrowRight" });
    expect(screen.getByRole("tabpanel").textContent).toContain("Saltnever sent");
    fireEvent.keyDown(tabs[1] as HTMLElement, { key: "End" });
    expect(screen.getByRole("tabpanel").textContent).toContain("9,150 bytes");
  });
});

describe("ActivityList", () => {
  it("lists actions, counts failures, and retries a failed one", () => {
    const onRetry = vi.fn();
    render(
      <ActivityList
        title="Recent activity"
        empty="Nothing yet."
        items={[
          {
            id: "1",
            status: "success",
            statusText: "on the ledger",
            label: "Consent",
            time: "14:32",
            ms: 31_000,
          },
          {
            id: "2",
            status: "danger",
            statusText: "failed",
            label: "Answer",
            time: "14:35",
            onRetry,
          },
        ]}
      />,
    );
    expect(screen.getByText("1 failed")).toBeTruthy();
    const rows = screen.getAllByTestId("activity-row");
    expect(rows[0]?.textContent).toContain("31\u00a0s");
    fireEvent.click(within(rows[1] as HTMLElement).getByRole("button", { name: "↻ Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("says when there is nothing yet", () => {
    render(<ActivityList title="Recent activity" empty="Nothing yet." items={[]} />);
    expect(screen.getByText("Nothing yet.")).toBeTruthy();
  });
});

describe("CodeView", () => {
  it("colours JSON: keys, strings, numbers and literals", () => {
    expect(tokenize('{"a": "b", "n": 1.5, "t": true}').filter((t) => t.kind !== "plain")).toEqual([
      { kind: "key", text: '"a"' },
      { kind: "string", text: '"b"' },
      { kind: "key", text: '"n"' },
      { kind: "number", text: "1.5" },
      { kind: "key", text: '"t"' },
      { kind: "literal", text: "true" },
    ]);
  });

  it("lays JSON out over numbered lines, and shows anything else as it is", () => {
    const { container, rerender } = render(<CodeView text='{"a":1}' label="Visit copy" />);
    expect(container.querySelectorAll(".code-view__n")).toHaveLength(3);
    rerender(<CodeView text="tsr1.abc" label="Request code" />);
    expect(container.querySelector("code")?.textContent).toBe("1tsr1.abc\n");
  });
});

describe("DropZone", () => {
  it("opens a dropped or chosen file", () => {
    const onFile = vi.fn();
    render(
      <DropZone label="Open a proof file" hint="or drop it here" accept=".json" onFile={onFile} />,
    );
    const input = screen.getByLabelText("Open a proof file", { exact: false }) as HTMLInputElement;
    const file = new File(["{}"], "answer.json");
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFile).toHaveBeenCalledWith(file);
    fireEvent.drop(input.closest("label") as HTMLElement, { dataTransfer: { files: [file] } });
    expect(onFile).toHaveBeenCalledTimes(2);
  });
});

describe("QrTile", () => {
  it("shows the code as a QR code and as text, and opens a full-screen zoom modal", () => {
    render(
      <QrTile value="tsr1.abc" label="QR code of the request" caption="Give it to the patient." />,
    );
    expect(screen.getByRole("img", { name: "QR code of the request" })).toBeTruthy();
    expect(screen.getByText("tsr1.abc")).toBeTruthy();
    expect(screen.getByText("Give it to the patient.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Enlarge QR" }));
    const dialog = screen.getByRole("dialog", { name: "QR code of the request" });
    expect(dialog).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close full-screen QR" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("encodes case-insensitive patient cards in compact QR Alphanumeric mode while keeping JSON exact", () => {
    const card = `tpc1.${"a".repeat(64)}.${"b".repeat(64)}`;
    const encoded = encodeQrPayload(card);
    expect(encoded.mode).toBe("Alphanumeric");
    expect(encoded.data).toBe(card.toUpperCase());
    // Decoded uppercase QR still routes back to the exact lowercase patientCard
    const parsed = parseQrPayload(encoded.data);
    expect(parsed.kind).toBe("patientCard");
    if (parsed.kind === "patientCard") {
      expect(parsed.raw).toBe(card);
    }

    // Rendered SVG for 134-char patient card uses 37x37 modules + 8 quiet zone = 45x45 viewBox
    render(<QrTile value={card} label="Patient card QR" />);
    const svg = screen.getByRole("img", { name: "Patient card QR" });
    expect(svg.getAttribute("viewBox")).toBe("0 0 45 45");

    // Case-sensitive JSON visit copy stays in Byte mode untouched
    const json = '{"type":"telesphoros-visit","ct":"AbCdEf"}';
    expect(encodeQrPayload(json)).toEqual({ data: json, mode: "Byte" });
  });
});
