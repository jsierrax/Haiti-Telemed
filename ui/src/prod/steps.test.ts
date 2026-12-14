import { describe, expect, it } from "vitest";
import type { ActionResult } from "./action";
import { stepsOf } from "./actionSteps";
import { activityOf, timeOf } from "./activity";
import type { HistoryEntry } from "./history";
import { translateProd } from "./i18n";

const t = (key: Parameters<typeof translateProd>[1], values?: Record<string, string | number>) =>
  translateProd("en", key, values);
const plan = { prover: "device", payer: "hrdf" } as const;
const none = { stage: null, startedAt: {}, failedAt: null, result: null };

const result = (over: Partial<ActionResult> = {}): ActionResult =>
  ({
    txId: "00ab",
    ledger: null,
    proofFile: null,
    ms: { building: 900, proving: 146_000, paying: 23_000, confirming: 2_300 },
    prover: "device",
    payer: "hrdf",
    provenHex: "00",
    bytes: 1,
    disclosure: { public: [], private: [] },
    ...over,
  }) as ActionResult;

describe("the stepper's steps", () => {
  it("are absent before the first action", () => {
    expect(stepsOf(none, plan, t)).toBeNull();
  });

  it("show the stage in progress, with when it started", () => {
    const steps = stepsOf({ ...none, stage: "proving", startedAt: { proving: 42 } }, plan, t);
    expect(steps?.map((s) => s.state)).toEqual(["done", "active", "todo", "todo"]);
    expect(steps?.[1]).toMatchObject({ label: "Proved", detail: "on this device", startedAt: 42 });
    expect(steps?.[2]?.detail).toBe("HRDF");
  });

  it("show the failed stage in red, and nothing after it", () => {
    const steps = stepsOf({ ...none, failedAt: "paying" }, plan, t);
    expect(steps?.map((s) => s.state)).toEqual(["done", "done", "failed", "todo"]);
  });

  it("show every stage done, with how long each took, and who did it", () => {
    const steps = stepsOf(
      { ...none, result: result({ prover: "service", payer: "own" }) },
      plan,
      t,
    );
    expect(steps?.map((s) => s.state)).toEqual(["done", "done", "done", "done"]);
    expect(steps?.map((s) => s.detail)).toEqual([
      "in this page",
      "by HRDF's service",
      "your wallet",
      "in a block",
    ]);
    expect(steps?.[1]?.ms).toBe(146_000);
  });

  it("for a proof file, leave paying to the researcher", () => {
    const file = {
      type: "telesphoros-proof",
      format: 1,
      network: "n",
      contract: "c",
      tx: "00",
    } as const;
    const steps = stepsOf({ ...none, result: result({ proofFile: file, txId: null }) }, plan, t);
    expect(steps?.map((s) => s.state)).toEqual(["done", "done", "todo", "todo"]);
    expect(steps?.[2]?.detail).toBe("the researcher pays the file");
  });
});

describe("a history entry as a row of recent activity", () => {
  const entry: HistoryEntry = {
    id: "1",
    circuit: "grantConsent",
    subject: "FIU diabetes 2026",
    at: new Date(2026, 10, 2, 14, 32).toISOString(),
    status: "failed",
    txId: null,
    prover: "service",
    payer: "hrdf",
    ms: {},
    bytes: 9150,
    retry: { provenHex: "00", landing: { kind: "study", id: "ab" } },
  };

  it("says what it was, when, and offers Retry for a failed payment", () => {
    let retried: HistoryEntry | null = null;
    const row = activityOf(entry, t, (e) => {
      retried = e;
    });
    expect(row).toMatchObject({
      status: "danger",
      statusText: "failed",
      label: "Consent given",
      subject: "FIU diabetes 2026",
      icon: "shield-check",
      time: "14:32",
    });
    expect(row.day).toMatch(/^\d{1,2} \w+/);
    row.onRetry?.();
    expect(retried).toBe(entry);
  });

  it("shows the total time of one that landed, and no Retry", () => {
    const { retry: _paid, ...landed } = entry;
    const row = activityOf(
      { ...landed, status: "landed", ms: { proving: 7000, paying: 23_000 } },
      t,
      () => {},
    );
    expect(row).toMatchObject({ status: "success", statusText: "on the ledger", ms: 30_000 });
    expect(row.onRetry).toBeUndefined();
    expect(timeOf(new Date(2026, 0, 1, 9, 5).toISOString())).toBe("09:05");
  });
});
