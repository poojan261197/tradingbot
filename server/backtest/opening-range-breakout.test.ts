import { describe, expect, it } from "vitest";
import { buildOpeningRangeBreakoutTrades } from "./opening-range-breakout";
import type { BacktestConfig, HistoricalBar } from "./types";

function nyBar(hour: number, minute: number, values: Partial<HistoricalBar> = {}): HistoricalBar {
  const price = values.c ?? 100;
  return {
    t: new Date(Date.UTC(2024, 0, 2, hour + 5, minute)).toISOString(),
    o: values.o ?? price,
    h: values.h ?? price,
    l: values.l ?? price,
    c: price,
    v: values.v ?? 100,
    n: values.n ?? 10,
    vw: values.vw ?? price,
  };
}

const config: BacktestConfig = {
  symbols: ["AAA"],
  startDate: "2024-01-02",
  endDate: "2024-01-02",
  strategies: ["opening_range_breakout"],
  slippagePct: 0,
  commissionPerTrade: 0,
  initialCapital: 100_000,
  maxOpenTrades: 3,
  stopLossPct: 0.04,
  takeProfitPct: 0.08,
};

function trades(params: { vix?: number; earnings?: boolean; target?: boolean } = {}) {
  return buildOpeningRangeBreakoutTrades({
    config,
    intraday30BySymbol: new Map([["AAA", [
      nyBar(9, 30, { o: 100, h: 101, l: 99, c: 100, v: 100 }),
      nyBar(10, 0, { o: 100, h: 103, l: 100, c: 102, v: 200 }),
    ]]]),
    intraday5BySymbol: new Map([["AAA", [
      nyBar(10, 30, params.target ? { o: 102, h: 106, l: 101.25, c: 105 } : { o: 102, h: 103, l: 101.25, c: 102 }),
      nyBar(15, 45, { o: 104, h: 104, l: 104, c: 104 }),
    ]]]),
    vixBars: [{
      t: "2024-01-01T08:00:00.000Z",
      o: params.vix ?? 20,
      h: params.vix ?? 20,
      l: params.vix ?? 20,
      c: params.vix ?? 20,
      v: 0,
      n: 0,
      vw: params.vix ?? 20,
    }],
    earningsDaysBySymbol: new Map(params.earnings ? [["AAA", new Set(["2024-01-02"])]] : []),
  });
}

describe("opening range breakout backtest", () => {
  it("uses a completed opening range and exits at the 15:45 five-minute bar", () => {
    const result = trades();
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      side: "long",
      entryPrice: 102,
      exitPrice: 104,
      exitReason: "end_of_day",
      entryDate: "2024-01-02T15:30:00.000Z",
      exitDate: "2024-01-02T20:45:00.000Z",
    });
  });

  it("takes the 2x opening-range target before the hard-flat time", () => {
    const result = trades({ target: true });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ exitPrice: 106, exitReason: "take_profit" });
  });

  it("does not trade in a VIX crisis or on an earnings day", () => {
    expect(trades({ vix: 36 })).toEqual([]);
    expect(trades({ earnings: true })).toEqual([]);
  });

  it("fills a stop gap at the executable five-minute open", () => {
    const result = buildOpeningRangeBreakoutTrades({
      config,
      intraday30BySymbol: new Map([["AAA", [
        nyBar(9, 30, { o: 100, h: 101, l: 99, c: 100, v: 100 }),
        nyBar(10, 0, { o: 100, h: 103, l: 100, c: 102, v: 200 }),
      ]]]),
      intraday5BySymbol: new Map([["AAA", [nyBar(10, 30, { o: 99, h: 100, l: 98, c: 99 })]]]),
      vixBars: [{ ...nyBar(8, 0, { c: 20 }), t: "2024-01-01T13:00:00.000Z" }],
      earningsDaysBySymbol: new Map(),
    });
    expect(result[0]).toMatchObject({ entryPrice: 99, exitPrice: 99, exitReason: "stop_loss" });
  });
});
