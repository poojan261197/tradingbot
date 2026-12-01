import { describe, expect, it } from "vitest";
import type { HistoricalBar } from "./types";
import {
  buildRelativeStrengthCandidates,
  normalizeRelativeStrengthConfig,
  simulateRelativeStrengthBracketExit,
} from "./relative-strength-rotation";

function bars(dailyReturn: number, wobble = 0.0002, days = 70): HistoricalBar[] {
  let close = 100;
  return Array.from({ length: days }, (_, index) => {
    close *= 1 + dailyReturn + (index % 2 === 0 ? wobble : -wobble);
    return {
      t: new Date(Date.UTC(2024, 0, 1 + index)).toISOString(),
      o: close - 0.25,
      h: close + 0.75,
      l: close - 0.75,
      c: close,
      v: 1_000_000,
      n: 100,
      vw: close,
    };
  });
}

const config = normalizeRelativeStrengthConfig({
  symbols: ["AAA", "BBB"],
  startDate: "2024-01-01",
  endDate: "2024-04-01",
  strategies: ["relative_strength_rotation"],
  slippagePct: 0.001,
  commissionPerTrade: 0,
  initialCapital: 100_000,
  maxOpenTrades: 5,
  stopLossPct: 0.04,
  takeProfitPct: 0.08,
});

describe("relative strength rotation candidates", () => {
  it("selects the top-decile eligible stock using only supplied prior history", () => {
    const candidates = buildRelativeStrengthCandidates({
      historiesBySymbol: new Map([
        ["AAA", bars(0.004, 0.0001)],
        ["BBB", bars(0.002, 0.0015)],
      ]),
      spyHistory: bars(0.001, 0.0002),
      config,
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.symbol).toBe("AAA");
    expect(candidates[0]?.rankPercentile).toBe(1);
  });

  it("does not select candidates when SPY is below its market-filter moving average", () => {
    const fallingSpy = bars(-0.002, 0.0002);
    const candidates = buildRelativeStrengthCandidates({
      historiesBySymbol: new Map([
        ["AAA", bars(0.004, 0.0001)],
        ["BBB", bars(0.002, 0.0015)],
      ]),
      spyHistory: fallingSpy,
      config,
    });

    expect(candidates).toEqual([]);
  });

  it("rejects a stock that has already run more than the five-day chase limit", () => {
    const chased = bars(0.002, 0.0002);
    const last = chased[chased.length - 1]!;
    last.c = chased[chased.length - 6]!.c * 1.12;
    last.o = last.c;
    last.h = last.c;
    last.l = last.c;
    const candidates = buildRelativeStrengthCandidates({
      historiesBySymbol: new Map([
        ["AAA", chased],
        ["BBB", bars(0.002, 0.0015)],
      ]),
      spyHistory: bars(0.001, 0.0002),
      config,
    });

    expect(candidates.map((candidate) => candidate.symbol)).not.toContain("AAA");
  });
});

describe("relative strength bracket exits", () => {
  it("fills an adverse gap at the actual open", () => {
    const result = simulateRelativeStrengthBracketExit({
      bar: { ...bars(0)[0]!, o: 85, h: 90, l: 80, c: 88 },
      stopPrice: 95,
      takePrice: 110,
    });

    expect(result).toEqual({ exitPrice: 85, exitReason: "stop_loss" });
  });

  it("fills a favorable target gap at the actual open", () => {
    const result = simulateRelativeStrengthBracketExit({
      bar: { ...bars(0)[0]!, o: 115, h: 120, l: 112, c: 118 },
      stopPrice: 95,
      takePrice: 110,
    });

    expect(result).toEqual({ exitPrice: 115, exitReason: "take_profit" });
  });

  it("uses conservative stop-first ordering when both levels trade in one bar", () => {
    const result = simulateRelativeStrengthBracketExit({
      bar: { ...bars(0)[0]!, o: 100, h: 115, l: 90, c: 105 },
      stopPrice: 95,
      takePrice: 110,
    });

    expect(result).toEqual({ exitPrice: 95, exitReason: "stop_loss" });
  });
});
