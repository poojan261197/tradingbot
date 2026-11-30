import { describe, expect, it } from "vitest";
import {
  IBS_DAILY_ENTRY_THRESHOLD,
  IBS_DAILY_MAX_OPEN_POSITIONS,
  IBS_DAILY_QUANTITY,
  IBS_DAILY_STRATEGY,
  assessIbsEntryEligibility,
  attestIbsPaperActivation,
  buildIbsActivationSnapshot,
  completedDailyBars,
  computeIbs,
  determineIbsExit,
  isIbsDailySymbol,
  isIbsPaperStockOrder,
} from "./ibs-daily-mean-reversion";

describe("validated IBS daily ETF policy", () => {
  it("calculates IBS only from a final bar and excludes the current session bar", () => {
    expect(computeIbs({ h: 110, l: 100, c: 100.9 })).toBeCloseTo(0.09);
    expect(computeIbs({ h: 100, l: 100, c: 100 })).toBeNull();
    const bars = completedDailyBars([
      { t: "2026-06-23T20:00:00Z", o: 104, h: 110, l: 100, c: 100.9 },
      { t: "2026-06-24T15:00:00Z", o: 101, h: 103, l: 99, c: 102 },
    ], true, "2026-06-24");
    expect(bars).toHaveLength(1);
    expect(computeIbs(bars[0]!)).toBeLessThan(IBS_DAILY_ENTRY_THRESHOLD);
  });

  it("requires an exact active paper activation attestation", () => {
    const activation = {
      id: 12,
      strategy: IBS_DAILY_STRATEGY,
      status: "paper_active",
      configSnapshotJson: JSON.stringify(buildIbsActivationSnapshot()),
    };
    expect(attestIbsPaperActivation(activation as any)).toMatchObject({ allowed: true, activationId: 12 });
    expect(attestIbsPaperActivation({ ...activation, configSnapshotJson: JSON.stringify({ ...buildIbsActivationSnapshot(), entryThreshold: 0.2 }) } as any).allowed).toBe(false);
    expect(attestIbsPaperActivation(null).allowed).toBe(false);
  });

  it("locks the ETF universe, one-share sizing, and two-position cap", () => {
    expect(["SPY", "QQQ", "IWM"].every(isIbsDailySymbol)).toBe(true);
    expect(isIbsDailySymbol("AAPL")).toBe(false);
    expect(IBS_DAILY_QUANTITY).toBe(1);
    expect(IBS_DAILY_MAX_OPEN_POSITIONS).toBe(2);
    expect(assessIbsEntryEligibility({ symbol: "SPY", ibs: 0.05, activationId: 4, hasOpenPosition: false, openIbsPositions: 2, exitedOnCompletedBar: false }).allowed).toBe(false);
    expect(assessIbsEntryEligibility({ symbol: "SPY", ibs: 0.05, activationId: 4, hasOpenPosition: false, openIbsPositions: 0, exitedOnCompletedBar: true }).allowed).toBe(false);
    expect(assessIbsEntryEligibility({ symbol: "SPY", ibs: 0.05, activationId: null, hasOpenPosition: false, openIbsPositions: 0, exitedOnCompletedBar: false }).allowed).toBe(false);
    expect(isIbsPaperStockOrder({ symbol: "SPY", quantity: 1, side: "buy", assetType: "stock", paperMode: true })).toBe(true);
    expect(isIbsPaperStockOrder({ symbol: "SPY", quantity: 1, side: "buy", assetType: "option", paperMode: true })).toBe(false);
    expect(isIbsPaperStockOrder({ symbol: "SPY", quantity: 1, side: "buy", assetType: "stock", paperMode: false })).toBe(false);
  });

  it("preserves exit priority: stop, then IBS, then time stop", () => {
    expect(determineIbsExit({ entryPrice: 100, mark: 80, ibs: 0.95, completedBarsSinceEntry: 30 })).toBe("emergency_stop");
    expect(determineIbsExit({ entryPrice: 100, mark: 100, ibs: 0.95, completedBarsSinceEntry: 30 })).toBe("ibs_exit");
    expect(determineIbsExit({ entryPrice: 100, mark: 100, ibs: 0.4, completedBarsSinceEntry: 20 })).toBe("time_stop");
  });
});
