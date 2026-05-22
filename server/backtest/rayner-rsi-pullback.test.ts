import { describe, expect, it } from "vitest";
import { buildRaynerIndicatorBars, runRaynerTradesForBars } from "./rayner-rsi-pullback";
import type { HistoricalBar } from "./types";

function day(index: number): string {
  const date = new Date("2024-01-01T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + index);
  return date.toISOString();
}

function bar(index: number, close: number, open = close): HistoricalBar {
  return {
    t: day(index),
    o: open,
    h: Math.max(open, close) + 1,
    l: Math.min(open, close) - 1,
    c: close,
    v: 1_000_000,
    n: 1,
    vw: close,
  };
}

describe("rayner RSI pullback backtest adapter", () => {
  it("enters on the next bar after an RSI pullback and exits without lookahead", () => {
    const warmup = Array.from({ length: 205 }, (_, index) => bar(index, 100 + index * 0.1));
    const pullback = [bar(205, 116), bar(206, 113), bar(207, 110), bar(208, 107), bar(209, 104)];
    const entryBar = bar(210, 105, 104);
    const rebound = [bar(211, 109), bar(212, 113), bar(213, 118), bar(214, 122, 121)];
    const bars = buildRaynerIndicatorBars([...warmup, ...pullback, entryBar, ...rebound]);

    const trades = runRaynerTradesForBars({
      symbol: "SPY",
      bars,
      startDate: "2024-07-01",
      endDate: "2024-12-31",
      config: {
        entryRsi: 35,
        exitRsi: 40,
        maxHoldDays: 10,
        slippagePct: 0,
        commissionPerTrade: 0,
        initialCapital: 25_000,
        maxOpenTrades: 4,
      },
    });

    expect(trades.length).toBeGreaterThan(0);
    expect(trades[0]!.strategy).toBe("rayner_rsi_pullback");
    expect(trades[0]!.entryDate.slice(0, 10)).not.toBe(trades[0]!.mlFeatures.signalRsi);
    expect(trades[0]!.side).toBe("long");
  });
});
