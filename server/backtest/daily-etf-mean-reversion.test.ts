import { describe, expect, it } from "vitest";
import {
  isDailyEtfMeanReversionEntrySignal,
  isDailyEtfMeanReversionExitSignal,
} from "./daily-etf-mean-reversion";
import type { HistoricalBar } from "./types";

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
});
