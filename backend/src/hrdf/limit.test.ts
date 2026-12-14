import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DailyLimit, fileStore } from "./limit.js";

describe("HRDF's daily limit", () => {
  it("pays up to the limit, then refuses until the next day (UTC)", () => {
    let now = new Date("2026-11-02T23:59:00Z");
    const limit = new DailyLimit(2, () => now);
    expect([limit.take(), limit.take(), limit.take()]).toEqual([true, true, false]);
    expect(limit.remaining()).toBe(0);
    expect(limit.secondsUntilTomorrow()).toBe(60);
    now = new Date("2026-11-03T00:00:01Z");
    expect(limit.remaining()).toBe(2);
    expect(limit.take()).toBe(true);
  });

  it("gives a place back when a payment fails", () => {
    const limit = new DailyLimit(1);
    expect(limit.take()).toBe(true);
    limit.giveBack();
    expect(limit.take()).toBe(true);
    expect(limit.take()).toBe(false);
  });

  it("keeps the count across a restart, and nothing but the day and the count", () => {
    const file = join(mkdtempSync(join(tmpdir(), "hrdf-")), "limit.json");
    const now = () => new Date("2026-11-02T10:00:00Z");
    const first = new DailyLimit(3, now, fileStore(file));
    first.take();
    first.take();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ day: "2026-11-02", used: 2 });
    const restarted = new DailyLimit(3, now, fileStore(file));
    expect(restarted.remaining()).toBe(1);
  });

  it("refuses a limit that isn't a whole number", () => {
    expect(() => new DailyLimit(-1)).toThrow();
    expect(() => new DailyLimit(1.5)).toThrow();
  });
});
