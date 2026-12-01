import { describe, expect, it } from "vitest";
import type { StockBar } from "../alpaca-client";
import {
  buildPriceDataFromHistoricalBars,
  buildStrategySignalForPriceData,
  meanReversionLongStrategy,
  type PriceData,
} from "./strategy-signals";

const base: PriceData = {
  symbol: "SPY",
  price: 100,
  change: 1,
  changePct: 1,
  volume: 60_000_000,
  high: 101,
  low: 99,
  open: 99.5,
  prevClose: 99,
  rsi: 20,
  macd: 1,
  macdSignal: 0,
  sma20: 98,
  sma50: 95,
  bollingerUpper: 110,
  bollingerLower: 99.5,
  atr: 2,
  bid: 99.99,
  ask: 100.01,
};

describe("strategy signal module", () => {
  it("routes supported strategies and rejects unknown names", () => {
    expect(buildStrategySignalForPriceData("momentum", base)?.strategy).toBe("momentum");
    expect(buildStrategySignalForPriceData("sentiment", base)?.strategy).toBe("sentiment");
    expect(buildStrategySignalForPriceData("unknown", base)).toBeNull();
  });

  it("keeps the long-only mean-reversion boundary", () => {
    const bearish = meanReversionLongStrategy({
      ...base,
      price: 120,
      rsi: 80,
      bollingerUpper: 110,
      bollingerLower: 90,
      sma20: 100,
    });
    expect(bearish.direction).toBe("neutral");
    expect(bearish.strength).toBe(0);
    expect(bearish.strategy).toBe("mean_reversion_long");
  });

  it("builds price data from completed bars", () => {
    const daily: StockBar[] = [
      { t: "2026-01-02T21:00:00.000Z", o: 98, h: 100, l: 97, c: 99, v: 1_000 },
      { t: "2026-01-05T21:00:00.000Z", o: 99, h: 102, l: 98, c: 101, v: 2_000 },
    ];
    const result = buildPriceDataFromHistoricalBars("SPY", daily);
    expect(result).toMatchObject({ symbol: "SPY", price: 101, prevClose: 99, change: 2 });
    expect(result?.volume).toBe(2_000);
  });
});
