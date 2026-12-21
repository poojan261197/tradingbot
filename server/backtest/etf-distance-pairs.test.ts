import { describe, expect, it } from "vitest";
import type { HistoricalBar } from "./types";
import {
  BASE_COSTS, BASE_RULES, ETF_UNIVERSE, dailyNavMetrics, matchedRandomControls,
  replayPairs, schedulePairs, selectDistancePair, spyCalendarNav, validateBars,
  type Bars, type PairOrder,
} from "./etf-distance-pairs";

function bar(t: string, c: number, o = c): HistoricalBar {
  return { t, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 50_000, n: 0, vw: c };
}

function fixture(offsets: number[]): Bars {
  const bars = Object.fromEntries(ETF_UNIVERSE.map(s => [s, []])) as unknown as Bars;
  const date = new Date("2020-01-02T00:00:00Z");
  const slopes = { IWM: 10, QQQ: 0, SPY: 0, XLF: 25, XLK: 60 };
  for (let i = 0; i < offsets.length; i++) {
    while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
    for (const symbol of ETF_UNIVERSE) {
      const c = 100 + slopes[symbol] * i + (symbol === "QQQ" ? offsets[i] : 0);
      bars[symbol].push(bar(date.toISOString(), c));
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return bars;
}
const rules = { ...BASE_RULES, formation: 4, window: 8 };
const handOrder: PairOrder = {
  long: "SPY", short: "QQQ", entry: 1, exit: 2, reason: "stop", entrySignalZ: 2.2,
};

describe("ETF distance pairs", () => {
  it("checks exact exchange sessions, unique dates, finite positive OHLCV and ranges", () => {
    const bars = fixture([0, 1, -1, 0]);
    const calendar = bars.SPY.map(b => b.t.slice(0, 10));
    expect(validateBars(bars, calendar)).toEqual({ IWM: 4, QQQ: 4, SPY: 4, XLF: 4, XLK: 4 });
    expect(() => validateBars(bars, calendar.slice(1))).toThrow("session count");
    expect(() => validateBars(bars, [calendar[0], ...calendar])).toThrow("calendar");
    const date = bars.XLF[1].t;
    bars.XLF[1].t = bars.XLF[0].t;
    expect(() => validateBars(bars, calendar)).toThrow("date mismatch");
    bars.XLF[1].t = date;
    for (const invalid of [0, -1, NaN, Infinity]) {
      bars.XLF[1].v = invalid;
      expect(() => validateBars(bars, calendar)).toThrow("OHLCV");
    }
    bars.XLF[1].v = 10;
    bars.XLF[1].h = bars.XLF[1].c - 1;
    expect(() => validateBars(bars, calendar)).toThrow("OHLCV");
  });

  it("selects on normalized formation closes, excluding future bars and constant spreads", () => {
    const bars = fixture([0, 1, -1, 0, 10, -5, 0]);
    const m = selectDistancePair(bars, 0, 4)!;
    expect([m.left, m.right]).toEqual(["QQQ", "SPY"]);
    expect(m.distance).toBeCloseTo(.0002, 12);
    expect(m.mean).toBeCloseTo(0, 12);
    expect(m.deviation).toBeCloseTo(Math.sqrt(.0002 / 3), 12);
    for (const b of bars.QQQ.slice(4)) b.c *= 100;
    expect(selectDistancePair(bars, 0, 4)).toEqual(m);
    for (const symbol of ETF_UNIVERSE) bars[symbol].forEach(b => { b.c = 10; });
    expect(selectDistancePair(bars, 0, 4)).toBeNull();
    expect(schedulePairs(bars, 4, rules).orders).toHaveLength(0);
  });

  it.each([
    { next: 0, want: "convergence" }, { next: 5, want: "stop" },
  ])("executes the $want close signal at the following open", ({ next, want }) => {
    const bars = fixture([0, 1, -1, 0, 2, next, 0, 0, 0]);
    const { orders } = schedulePairs(bars, 4, rules);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ long: "SPY", short: "QQQ", entry: 5, exit: 6, reason: want });
  });

  it("reverses the legs on a negative crossing, and enforces open-to-open holding and fold boundaries", () => {
    const bars = fixture([0, 1, -1, 0, -2, -2, -2, -2, -2, -2, -2, -2, -2]);
    const timed = schedulePairs(bars, 4, { ...rules, maxHold: 2 });
    expect(timed.orders[0]).toMatchObject({ long: "QQQ", short: "SPY", entry: 5, exit: 7, reason: "time" });
    expect(timed.orders).toHaveLength(1);
    const forced = schedulePairs(bars, 4, { ...rules, window: 4 });
    expect(forced.orders[0]).toMatchObject({ entry: 5, exit: 7, reason: "window" });
    expect(forced.folds.map(f => [f.formationEnd, f.start, f.end])).toEqual([[3, 4, 7], [7, 8, 11], [11, 12, 12]]);
  });

  it("suppresses entries past the stop, stale signals, and entries due on a window's final open", () => {
    const overshoot = fixture([0, 1, -1, 0, 5, 2, 2, 2, 0]);
    expect(schedulePairs(overshoot, 4, rules).orders).toHaveLength(0);
    const boundary = fixture([0, 1, -1, 0, 0, 0, 2, 2]);
    expect(schedulePairs(boundary, 4, rules).orders).toHaveLength(0);
  });

  it("reconciles actual opening gaps, marks, all four fees, entry cap and Friday-to-Monday borrow", () => {
    const bars = fixture([0, 0, 0, 0]);
    bars.SPY[1] = bar(bars.SPY[1].t, 55, 50);
    bars.QQQ[1] = bar(bars.QQQ[1].t, 105, 100);
    bars.SPY[2] = bar(bars.SPY[2].t, 65, 40);
    bars.QQQ[2] = bar(bars.QQQ[2].t, 85, 110);
    const costs = { ...BASE_COSTS, capital: 1002, bps: 100, annualBorrow: .365 };
    const { nav, trades } = replayPairs(bars, [handOrder], 0, costs);
    const leg = 1000 / 2.02;
    const gross = leg * (-.20 - .10);
    const borrow = leg * 1.05 * .365 * 3 / 365;
    const fees = 4 + .01 * leg * (2 + .8 + 1.1);
    expect(trades[0].legNotional).toBeCloseTo(leg, 10);
    expect(trades[0].netPnl).toBeCloseTo(gross - fees - borrow, 10);
    expect(trades[0].fees).toBeCloseTo(fees, 10);
    expect(trades[0].borrow).toBeCloseTo(borrow, 10);
    expect(nav[0]).toBe(1002);
    expect(nav[1]).toBeCloseTo(1002 + leg * (.10 - .05 - .02) - 2, 10);
    expect(nav[2]).toBeCloseTo(1002 + gross - fees - borrow, 10);
    expect(nav[3]).toBe(nav[2]);
    expect(() => replayPairs(bars, [handOrder, handOrder], 0, costs)).toThrow("Overlapping");
  });

  it("replays random orientations on the same intervals and assesses both benchmark orders", () => {
    const bars = fixture([0, 0, 0, 0]);
    const costs = { ...BASE_COSTS, capital: 1000, bps: 20, annualBorrow: 0 };
    const res = replayPairs(bars, [handOrder], 0, costs);
    const ret = dailyNavMetrics(res.nav, 1000).totalReturnPct;
    const nulls = matchedRandomControls(bars, [handOrder], costs, ret, 128, 19);
    expect(nulls.p05).toBeCloseTo(ret, 12);
    expect(nulls.p95).toBeCloseTo(ret, 12);
    expect(nulls.upperTailFraction).toBe(1);
    const spy = spyCalendarNav(bars, 0, costs);
    expect(spy[0]).toBeCloseTo(999 / 1.002);
    expect(spy.at(-1)).toBeCloseTo(999 / 1.002 * .998 - 1);
    expect(dailyNavMetrics([100, 80, 110], 100).drawdownPct).toBeCloseTo(20);
  });
});
