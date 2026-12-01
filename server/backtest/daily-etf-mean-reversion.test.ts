import { describe, expect, it, vi } from "vitest";
import { fetchDailyHistoricalRange } from "./historical-fetcher";
import {
  isDailyEtfMeanReversionEntrySignal,
  isDailyEtfMeanReversionExitSignal,
  runDailyEtfMeanReversionBacktest,
} from "./daily-etf-mean-reversion";
import type { BacktestConfig, HistoricalBar } from "./types";

vi.mock("./historical-fetcher", () => ({ fetchDailyHistoricalRange: vi.fn() }));

function bar(index: number, close: number, high = close + 1, low = close - 1): HistoricalBar {
  return { t: new Date(Date.UTC(2024, 0, index + 1)).toISOString(), o: close, h: high, l: low, c: close, v: 1_000_000, n: 1, vw: close };
}

describe("daily ETF mean-reversion signals", () => {
  it("uses IBS only at the completed bar extremes", () => {
    const lowClose = bar(0, 100, 110, 100);
    const highClose = bar(1, 110, 110, 100);
    expect(isDailyEtfMeanReversionEntrySignal("ibs_mean_reversion", [lowClose], false)).toBe(true);
    expect(isDailyEtfMeanReversionExitSignal("ibs_mean_reversion", [highClose], false)).toBe(true);
    expect(isDailyEtfMeanReversionEntrySignal("ibs_mean_reversion", [lowClose], false, 0.1)).toBe(true);
    expect(isDailyEtfMeanReversionEntrySignal("ibs_mean_reversion", [bar(2, 101, 110, 100)], false, 0.1)).toBe(false);
  });

  it("uses the prescribed calendar dates for month-turn entry and exit", () => {
    const bars = [bar(0, 100)];
    expect(isDailyEtfMeanReversionEntrySignal("month_turn_spy", bars, true)).toBe(true);
    expect(isDailyEtfMeanReversionExitSignal("month_turn_spy", bars, true)).toBe(true);
  });

  it("fills completed-close signals at the next open", async () => {
    const bars = [
      { ...bar(0, 100, 110, 100), o: 104 },
      { ...bar(1, 110, 110, 100), o: 105 },
      { ...bar(2, 104, 108, 102), o: 103 },
    ];
    vi.mocked(fetchDailyHistoricalRange).mockResolvedValue(bars);
    const config: BacktestConfig = {
      symbols: ["SPY"], startDate: "2024-01-01", endDate: "2024-01-03", strategies: ["ibs_mean_reversion"],
      slippagePct: 0, commissionPerTrade: 0, initialCapital: 100_000, maxOpenTrades: 1,
      stopLossPct: 0.04, takeProfitPct: 0.08, ibsEntryThreshold: 0.2, ibsExitThreshold: 0.8,
    };
    const result = await runDailyEtfMeanReversionBacktest(config, 1);
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({ entryDate: bars[1]!.t, entryPrice: 105, exitDate: bars[2]!.t, exitPrice: 103 });
    expect(result.strategyEquityCurves?.ibs_mean_reversion).toHaveLength(3);
    expect(result.strategyEquityCurves?.ibs_mean_reversion.at(-1)?.timestamp).toContain("2024-01-03");
  });

  it("fills an adverse stop gap at the next open rather than the unreachable stop", async () => {
    const bars = [
      { ...bar(0, 100, 110, 100), o: 100 },
      { ...bar(1, 95, 105, 90), o: 100 },
      { ...bar(2, 82, 85, 78), o: 80 },
    ];
    vi.mocked(fetchDailyHistoricalRange).mockResolvedValue(bars);
    const config: BacktestConfig = {
      symbols: ["SPY"], startDate: "2024-01-01", endDate: "2024-01-03", strategies: ["ibs_mean_reversion"],
      slippagePct: 0, commissionPerTrade: 0, initialCapital: 100_000, maxOpenTrades: 1,
      stopLossPct: 0.04, takeProfitPct: 0.08, meanReversionEmergencyStopPct: 0.15,
    };
    const result = await runDailyEtfMeanReversionBacktest(config, 1);
    expect(result.trades[0]).toMatchObject({ entryPrice: 100, exitPrice: 80, exitReason: "stop_loss" });
  });
});
