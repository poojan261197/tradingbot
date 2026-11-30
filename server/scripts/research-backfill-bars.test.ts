import { describe, expect, it } from "vitest";
import { parseBackfillBarsArgs } from "./research-backfill-bars";

describe("research backfill bars CLI", () => {
  it("parses required arguments", () => {
    expect(
      parseBackfillBarsArgs([
        "--symbols",
        "AAPL,MSFT,NVDA",
        "--timeframe",
        "5Min",
        "--start",
        "2024-01-01",
        "--end",
        "2026-05-17",
        "--source",
        "alpaca",
        "--user-id",
        "7",
      ]),
    ).toMatchObject({
      userId: 7,
      symbols: ["AAPL", "MSFT", "NVDA"],
      timeframe: "5Min",
      start: "2024-01-01",
      end: "2026-05-17",
      source: "alpaca",
      failFast: false,
    });
  });

  it("accepts --interval=30min as an alias for 30Min timeframe", () => {
    expect(
      parseBackfillBarsArgs([
        "--symbols",
        "SPY,QQQ,AAPL",
        "--interval=30min",
        "--start",
        "2024-01-01",
        "--end",
        "2025-01-01",
      ]),
    ).toMatchObject({
      symbols: ["SPY", "QQQ", "AAPL"],
      timeframe: "30Min",
    });
  });

  it("defaults symbols and accepts lookback windows for research backfill", () => {
    const parsed = parseBackfillBarsArgs([
      "--interval=30min",
      "--lookback=365",
    ], new Date("2026-06-13T12:00:00.000Z"));

    expect(parsed.symbols).toContain("SPY");
    expect(parsed.timeframe).toBe("30Min");
    expect(parsed.start).toBe("2025-06-13");
    expect(parsed.end).toBe("2026-06-13");
  });

  it("rejects unsupported source", () => {
    expect(() => parseBackfillBarsArgs([
      "--symbols",
      "AAPL",
      "--start",
      "2024-01-01",
      "--end",
      "2024-01-02",
      "--source",
      "polygon",
    ])).toThrow("--source must be alpaca or yahoo");
  });
});
