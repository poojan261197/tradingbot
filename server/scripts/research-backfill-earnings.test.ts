import { describe, expect, it } from "vitest";
import { parseBackfillEarningsArgs } from "./research-backfill-earnings";

describe("research earnings backfill CLI", () => {
  it("defaults to a 365-day top-50 research universe lookback", () => {
    const parsed = parseBackfillEarningsArgs([], new Date("2026-06-13T12:00:00.000Z"));

    expect(parsed.userId).toBe(1);
    expect(parsed.start).toBe("2025-06-13");
    expect(parsed.end).toBe("2026-06-13");
    expect(parsed.lookbackDays).toBe(365);
    expect(parsed.symbols).toContain("AAPL");
    expect(parsed.symbols).not.toContain("SPY");
    expect(parsed.symbols.length).toBeLessThanOrEqual(50);
  });

  it("accepts explicit symbol lists", () => {
    expect(parseBackfillEarningsArgs([
      "--symbols",
      "aapl,msft,nvda",
      "--lookback",
      "90",
    ], new Date("2026-06-13T12:00:00.000Z"))).toMatchObject({
      symbols: ["AAPL", "MSFT", "NVDA"],
      start: "2026-03-15",
      end: "2026-06-13",
    });
  });
});
