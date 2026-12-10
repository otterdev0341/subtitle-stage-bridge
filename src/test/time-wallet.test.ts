import { describe, expect, it } from "vitest";
import {
  GRACE_SECONDS,
  billableSeconds,
  canGoLive,
  computeBalance,
  formatDuration,
  formatUsageCode,
  generateUsageCode,
  hashUsageCode,
  isUsageCodeShape,
  mustStop,
  normalizeUsageCode,
  type LedgerEntry,
} from "@/lib/time-wallet";

const DAY = 86_400_000;
const t0 = Date.parse("2026-12-01T09:00:00Z");
const at = (ms: number) => new Date(t0 + ms).toISOString();
const credit = (seconds: number, when: number, validDays = 7): LedgerEntry => ({
  delta_seconds: seconds,
  created_at: at(when),
  expires_at: at(when + validDays * DAY),
});
const use = (seconds: number, when: number): LedgerEntry => ({
  delta_seconds: -seconds,
  created_at: at(when),
  expires_at: null,
});

describe("computeBalance", () => {
  it("subtracts usage from a code and reports its expiry", () => {
    const b = computeBalance([credit(3600, 0), use(600, 1000)], t0 + 2000);
    expect(b.seconds).toBe(3000);
    expect(b.nextExpiry).toBe(at(7 * DAY));
    expect(canGoLive(b)).toBe(true);
  });

  it("drops unused time when the code expires, without reviving paid usage as debt", () => {
    const b = computeBalance([credit(3600, 0), use(600, 1000)], t0 + 8 * DAY);
    expect(b.seconds).toBe(0);
    expect(canGoLive(b)).toBe(false);
  });

  it("draws from the code that expires first", () => {
    const entries = [credit(3600, 0, 30), credit(1800, 1000, 7), use(1800, 2000)];
    // The 7-day code paid the usage, so after it expires the 30-day code is untouched.
    expect(computeBalance(entries, t0 + 10 * DAY).seconds).toBe(3600);
  });

  it("carries grace overage as debt that the next code pays first", () => {
    const entries = [credit(600, 0), use(900, 1000)];
    const during = computeBalance(entries, t0 + 2000);
    expect(during.seconds).toBe(-300);
    expect(mustStop(during)).toBe(false);
    const after = computeBalance([...entries, credit(3600, 5000)], t0 + 6000);
    expect(after.seconds).toBe(3300);
  });

  it("stops once the grace period is used up", () => {
    expect(mustStop(computeBalance([credit(60, 0), use(60 + GRACE_SECONDS, 1)], t0 + 2))).toBe(
      true,
    );
  });

  it("usage after a code expired is debt even if an older ledger had time", () => {
    const b = computeBalance([credit(600, 0, 1), use(300, 2 * DAY)], t0 + 2 * DAY + 1);
    expect(b.seconds).toBe(-300);
  });
});

it("bills elapsed time between heartbeats with a cap for long gaps", () => {
  expect(billableSeconds(0, 30_400)).toBe(30);
  expect(billableSeconds(0, 10 * 60_000)).toBe(90);
  expect(billableSeconds(5000, 1000)).toBe(0);
});

describe("usage codes", () => {
  it("generates readable 12 character codes without look-alike characters", () => {
    for (let i = 0; i < 50; i++) {
      const code = generateUsageCode();
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(code).not.toMatch(/[01OIL]/);
      expect(isUsageCodeShape(code)).toBe(true);
    }
  });

  it("accepts codes typed in lower case or without dashes", async () => {
    expect(normalizeUsageCode(" abcd-efgh jkmn ")).toBe("ABCDEFGHJKMN");
    expect(formatUsageCode("abcdefghjkmn")).toBe("ABCD-EFGH-JKMN");
    expect(await hashUsageCode("abcd efgh jkmn")).toBe(await hashUsageCode("ABCD-EFGH-JKMN"));
    expect(await hashUsageCode("ABCD-EFGH-JKMN")).toMatch(/^[0-9a-f]{64}$/);
    expect(isUsageCodeShape("ABCD-EFGH-JKM0")).toBe(false);
    expect(isUsageCodeShape("ABCD-EFGH")).toBe(false);
  });
});

it("formats durations in Thai", () => {
  expect(formatDuration(3 * 3600 + 25 * 60)).toBe("3 ชม. 25 นาที");
  expect(formatDuration(540)).toBe("9 นาที");
  expect(formatDuration(-300)).toBe("-5 นาที");
});
