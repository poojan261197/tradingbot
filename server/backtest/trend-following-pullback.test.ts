import { describe, expect, it } from "vitest";
import { isTrendPullbackSignal, normalizeTrendFollowingConfig } from "./trend-following-pullback";
import type { BacktestConfig, HistoricalBar } from "./types";

function bar(index: number, close: number): HistoricalBar {
  return { t: new Date(Date.UTC(2024, 0, 1 + index)).toISOString(), o: close, h: close + 1, l: close - 1, c: close, v: 1_000_000, n: 1, vw: close };
}

const config = normalizeTrendFollowingConfig({
  symbols: ["AAA"], startDate: "2024-01-01", endDate: "2025-01-01", strategies: ["trend_following_pullback"],
  slippagePct: 0, commissionPerTrade: 0, initialCapital: 100_000, maxOpenTrades: 3, stopLossPct: 0.04, takeProfitPct: 0.08,
} satisfies BacktestConfig);

describe("trend following pullback signal", () => {
  it("requires sufficient completed history", () => {
    expect(isTrendPullbackSignal({ bars: Array.from({ length: 50 }, (_, index) => bar(index, 100 + index)), spyBars: [], config })).toBeNull();
  });

  it("detects a 50 EMA pullback inside a confirmed higher-timeframe trend", () => {
    const bars = Array.from({ length: 260 }, (_, index) => bar(index, 100 + index * 0.5));
    const spyBars = Array.from({ length: 260 }, (_, index) => bar(index, 400 + index * 0.2));
    bars.at(-1)!.l = bars.at(-1)!.c - 20;
    expect(isTrendPullbackSignal({ bars, spyBars, config })).toEqual({ stopPrice: 209.5 });
  });
});
