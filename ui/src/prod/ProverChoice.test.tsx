import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../lib/lang";
import ProverChoice, { defaultProver } from "./ProverChoice";

afterEach(() => cleanup());

describe("who proves", () => {
  it("defaults to the device when offered", () => {
    expect(defaultProver(["service", "device"])).toBe("device");
    expect(defaultProver(["wallet", "service"])).toBe("wallet");
  });

  it("offers only the build's options, and warns that the service sees the inputs", () => {
    setLang("en");
    const onChange = vi.fn();
    render(
      <ProverChoice
        offered={["device", "service"]}
        value="device"
        onChange={onChange}
        walletConnected
      />,
    );
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByText("My wallet")).toBeNull();
    expect(screen.getByText(/HRDF's server sees the private inputs/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /HRDF's proving service/ }));
    expect(onChange).toHaveBeenCalledWith("service");
  });

  it("can't prove with a wallet that isn't connected", () => {
    render(
      <ProverChoice
        offered={["device", "wallet"]}
        value="device"
        onChange={() => {}}
        walletConnected={false}
      />,
    );
    expect((screen.getByRole("radio", { name: /My wallet/ }) as HTMLInputElement).disabled).toBe(
      true,
    );
  });

  it("shows nothing when there is one option", () => {
    const { container } = render(
      <ProverChoice offered={["device"]} value="device" onChange={() => {}} walletConnected />,
    );
    expect(container.innerHTML).toBe("");
  });
});
