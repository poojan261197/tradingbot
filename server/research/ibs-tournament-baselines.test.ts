import { describe, expect, it } from "vitest";
import { buildIbsTournamentBaselines } from "./ibs-tournament-baselines";
import type { BacktestConfig, HistoricalBar } from "../backtest/types";

function bar(index: number, close: number, high = close + 1, low = close - 1): HistoricalBar {
  return { t: new Date(Date.UTC(2024, 0, index + 2)).toISOString(), o: close, h: high, l: low, c: close, v: 1000, n: 1, vw: close };
}

describe("IBS tournament baselines", () => {
  it("builds exposure-adjusted SPY and deterministic matched-random controls", () => {
    const bars = Array.from({ length: 80 }, (_, index) => bar(index, 100 + index * 0.2, 101 + index * 0.2, 99 + index * 0.2));
    const config: BacktestConfig = {
      symbols: ["SPY"], startDate: "2024-01-02", endDate: "2024-03-21", strategies: ["ibs_mean_reversion"],
      slippagePct: 0.001, commissionPerTrade: 0, initialCapital: 100_000, maxOpenTrades: 1,
      stopLossPct: 0.04, takeProfitPct: 0.08, meanReversionEmergencyStopPct: 0.15, meanReversionMaxHoldDays: 20, meanReversionRiskPerTradePct: 0.01,
    };
    const trades = [{ symbol: "SPY", assetType: "stock", strategy: "ibs_mean_reversion", entryDate: bars[5]!.t, exitDate: bars[8]!.t, entryPrice: bars[5]!.c, exitPrice: bars[8]!.c, side: "long", quantity: 100, grossPnL: 60, slippage: 0, commission: 0, netPnL: 60, holdBars: 3, regime: "test", mlFeatures: {}, mlProbability: 0, outcome: "win", exitReason: "end_of_day" }] as any;
    const result = buildIbsTournamentBaselines({ config, trades, barsBySymbol: new Map([["SPY", bars]]), iterations: 25, seed: 7 });
    expect(result.buyAndHoldSpy.exposureAdjusted.exposurePct).toBeGreaterThan(0);
    expect(result.randomEntry).toMatchObject({ iterations: 25, matchedTradeCount: 1 });
    expect(result.randomEntry.p95ProfitFactor).toBeGreaterThanOrEqual(result.randomEntry.p05ProfitFactor);
  });
});
