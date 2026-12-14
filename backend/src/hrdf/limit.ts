/**
 * HRDF's spending limit: at most `perDay` paid transactions per day (UTC), so the fee service
 * can't be drained by someone sending it patients' transactions in a loop. A place is taken
 * before paying and given back if the payment fails, so two requests at once can't both use the
 * last place.
 *
 * The count can be kept in a file, so restarting the service doesn't start the day over. It holds
 * only the day and a number: nothing about who sent what.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export type LimitState = { readonly day: string; readonly used: number };

export type LimitStore = { load(): LimitState | null; save(state: LimitState): void };

/** Keeps the count in a JSON file, written atomically. */
export function fileStore(path: string): LimitStore {
  return {
    load() {
      if (!existsSync(path)) return null;
      const s = JSON.parse(readFileSync(path, "utf8")) as Partial<LimitState>;
      return typeof s.day === "string" && typeof s.used === "number"
        ? { day: s.day, used: s.used }
        : null;
    },
    save(state) {
      writeFileSync(`${path}.tmp`, `${JSON.stringify(state)}\n`);
      renameSync(`${path}.tmp`, path);
    },
  };
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export class DailyLimit {
  private state: LimitState;

  constructor(
    readonly perDay: number,
    private readonly now: () => Date = () => new Date(),
    private readonly store: LimitStore | null = null,
  ) {
    if (!Number.isInteger(perDay) || perDay < 0)
      throw new Error("the daily limit is a whole number");
    this.state = store?.load() ?? { day: dayOf(now()), used: 0 };
  }

  private today(): LimitState {
    const day = dayOf(this.now());
    if (this.state.day !== day) this.set({ day, used: 0 });
    return this.state;
  }

  private set(state: LimitState) {
    this.state = state;
    this.store?.save(state);
  }

  /** Takes a place for one payment, or false when today's are all used. */
  take(): boolean {
    const s = this.today();
    if (s.used >= this.perDay) return false;
    this.set({ day: s.day, used: s.used + 1 });
    return true;
  }

  /** Gives back a place whose payment failed. */
  giveBack(): void {
    const s = this.today();
    if (s.used > 0) this.set({ day: s.day, used: s.used - 1 });
  }

  remaining(): number {
    return Math.max(0, this.perDay - this.today().used);
  }

  /** Seconds until the limit starts over, at midnight UTC. */
  secondsUntilTomorrow(): number {
    const n = this.now();
    const tomorrow = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1);
    return Math.ceil((tomorrow - n.getTime()) / 1000);
  }
}
