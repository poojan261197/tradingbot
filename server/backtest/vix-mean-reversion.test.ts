import { describe, expect, it } from "vitest";
import { buildVixMeanReversionTrades } from "./vix-mean-reversion";
import type { BacktestConfig, HistoricalBar } from "./types";

function bar(day: number, price: number, hour = 4): HistoricalBar {
  return {
    t: new Date(Date.UTC(2024, 0, day, hour)).toISOString(),
    o: price,
    h: price + 1,
    l: price - 1,
    c: price,
    v: 1_000_000,
    n: 100,
    vw: price,
  };
}

const config: BacktestConfig = {
  symbols: ["SPY"],
  startDate: "2024-01-25",
  endDate: "2024-01-30",
  strategies: ["vix_mean_reversion"],
  slippagePct: 0,
  commissionPerTrade: 0,
  initialCapital: 100_000,
  maxOpenTrades: 1,
  stopLossPct: 0.04,
  takeProfitPct: 0.08,
};

function histories(vixAfterEntry: number) {
  const spyBars = Array.from({ length: 30 }, (_, index) => bar(index + 1, 100 + index));
  const vixBars = Array.from({ length: 30 }, (_, index) => {
    const day = index + 1;
    const price = day <= 21 ? 15 : day === 22 ? 18 : day === 23 ? 20 : day === 24 ? 25 : day === 25 ? vixAfterEntry : 16;
    return bar(day, price, 8);
  });
  return { spyBars, vixBars };
}

describe("VIX mean-reversion backtest", () => {
  it("enters SPY only after a prior-day VIX spike and exits on VIX normalization", () => {
    const { spyBars, vixBars } = histories(15);
    const trades = buildVixMeanReversionTrades({ config, spyBars, vixBars });
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({
      symbol: "SPY",
      side: "long",
      quantity: 16,
      entryDate: "2024-01-25T04:00:00.000Z",
      exitDate: "2024-01-26T04:00:00.000Z",
      exitReason: "take_profit",
    });
  });

  it("exits at the next SPY open when prior-day VIX rises another 15%", () => {
    const { spyBars, vixBars } = histories(29);
    const trades = buildVixMeanReversionTrades({ config, spyBars, vixBars });
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ exitReason: "stop_loss", exitDate: "2024-01-26T04:00:00.000Z" });
  });
});
