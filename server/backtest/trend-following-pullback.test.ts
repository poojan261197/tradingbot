import { describe, expect, it } from "vitest";
import {
  isTrendPullbackSignal,
  normalizeTrendFollowingConfig,
  simulateTrendPullbackExit,
} from "./trend-following-pullback";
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

describe("trend following pullback exits", () => {
  it("fills an adverse stop gap at the open instead of the unreachable stop", () => {
    const result = simulateTrendPullbackExit({
      bars: [
        { ...bar(0, 100), o: 100, h: 102, l: 98 },
        { ...bar(1, 80), o: 80, h: 85, l: 75 },
      ],
      entryIndex: 0,
      stopPrice: 90,
      targetPrice: 120,
      config,
    });

    expect(result).toEqual({ exitIndex: 1, rawExitPrice: 80, exitReason: "stop_loss" });
  });

  it("uses conservative stop-first ordering when the entry bar touches both brackets", () => {
    const result = simulateTrendPullbackExit({
      bars: [{ ...bar(0, 100), o: 100, h: 110, l: 90 }],
      entryIndex: 0,
      stopPrice: 95,
      targetPrice: 105,
      config,
    });

    expect(result).toEqual({ exitIndex: 0, rawExitPrice: 95, exitReason: "stop_loss" });
  });

  it("executes a completed-close IBS exit at the next open", () => {
    const result = simulateTrendPullbackExit({
      bars: [
        { ...bar(0, 109), o: 100, h: 110, l: 90, c: 109 },
        { ...bar(1, 105), o: 105, h: 108, l: 100, c: 104 },
      ],
      entryIndex: 0,
      stopPrice: 50,
      targetPrice: 150,
      config: { ...config, exitOnIbs: true },
    });

    expect(result).toEqual({ exitIndex: 1, rawExitPrice: 105, exitReason: "end_of_day" });
  });
});
