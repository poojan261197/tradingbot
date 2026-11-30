import { describe, expect, it } from "vitest";
import { sizeCandidateStrategy } from "./strategy-sizing-framework";
import type { MarketRegime } from "./regime-detector";

const bullRegime: MarketRegime = {
  trend: "bull",
  volatility: "normal",
  breadth: "expanding",
  recommendedStrategies: ["relative_strength_rotation", "earnings_drift", "opening_range_breakout"],
  avoidStrategies: [],
};

const sidewaysRegime: MarketRegime = {
  trend: "sideways",
  volatility: "normal",
  breadth: "neutral",
  recommendedStrategies: ["statistical_pairs_trading", "vix_mean_reversion"],
  avoidStrategies: ["relative_strength_rotation", "earnings_drift", "opening_range_breakout"],
};

const crisisRegime: MarketRegime = {
  trend: "bear",
  volatility: "crisis",
  breadth: "contracting",
  recommendedStrategies: [],
  avoidStrategies: [
    "relative_strength_rotation",
    "earnings_drift",
    "opening_range_breakout",
    "statistical_pairs_trading",
    "vix_mean_reversion",
  ],
};

describe("strategy sizing framework", () => {
  it("caps relative strength exposure and scales it to zero when regime says avoid", () => {
    const allowed = sizeCandidateStrategy({
      strategy: "relative_strength_rotation",
      accountEquity: 100_000,
      regime: bullRegime,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.maxPositionPct).toBe(0.05);
    expect(allowed.maxTotalExposurePct).toBe(0.25);

    const avoided = sizeCandidateStrategy({
      strategy: "relative_strength_rotation",
      accountEquity: 100_000,
      regime: sidewaysRegime,
    });
    expect(avoided.allowed).toBe(false);
    expect(avoided.maxPositionPct).toBe(0);
  });

  it("sizes opening range breakout from risk divided by stop distance", () => {
    const decision = sizeCandidateStrategy({
      strategy: "opening_range_breakout",
      accountEquity: 100_000,
      regime: bullRegime,
      stopDistancePct: 0.02,
    });

    expect(decision.riskPerTradePct).toBe(0.005);
    expect(decision.maxPositionPct).toBe(0.1);
    expect(decision.maxSimultaneousPositions).toBe(3);
  });

  it("forces all strategies to cash in crisis", () => {
    const decision = sizeCandidateStrategy({
      strategy: "vix_mean_reversion",
      accountEquity: 100_000,
      regime: crisisRegime,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.maxTotalExposurePct).toBe(0);
    expect(decision.notes.join(" ")).toContain("Crisis regime");
  });

  it("sets dollar-neutral pair leg caps", () => {
    const decision = sizeCandidateStrategy({
      strategy: "statistical_pairs_trading",
      accountEquity: 100_000,
      regime: sidewaysRegime,
    });

    expect(decision.allowed).toBe(true);
    expect(decision.perLegPct).toBe(0.05);
    expect(decision.maxPositionPct).toBe(0.1);
    expect(decision.maxSimultaneousPositions).toBe(3);
  });
});
