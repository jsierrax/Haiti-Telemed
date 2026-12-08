import { describe, expect, it } from "vitest";
import { createStaffAccount, verifyStaffPin } from "./staff";

describe("local clinic staff PIN accounts", () => {
  it("hashes and verifies PINs without storing plaintext", async () => {
    const account = await createStaffAccount({
      name: "Dr. Marie",
      role: "doctor",
      pin: "4821",
      iterations: 1000,
    });
    expect(account.pinHash).toMatch(/^[0-9a-f]{64}$/);
    expect(account.pinHash).not.toContain("4821");
    expect(await verifyStaffPin(account, "4821")).toBe(true);
    expect(await verifyStaffPin(account, "0000")).toBe(false);
    expect(await verifyStaffPin(account, "")).toBe(false);
  });

  it("rejects empty names and short PINs", async () => {
    await expect(
      createStaffAccount({ name: "", role: "nurse", pin: "1234", iterations: 1000 }),
    ).rejects.toThrow();
    await expect(
      createStaffAccount({ name: "Jean", role: "nurse", pin: "123", iterations: 1000 }),
    ).rejects.toThrow();
  });
});
