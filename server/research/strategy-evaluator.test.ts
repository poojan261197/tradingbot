import { describe, expect, it } from "vitest";
import type { Trade } from "@shared/schema";
import { buildStrategyEvaluations } from "./strategy-evaluator";

function trade(strategy: string, pnl: number, closedAt: string, confidence = 0.7): Trade {
  return {
    id: Math.floor(Math.random() * 1_000_000),
    userId: 1,
    symbol: "SPY",
    side: "buy",
    type: "stock",
    strategy,
    quantity: 1,
    entryPrice: 100,
    exitPrice: 100 + pnl,
    pnl,
    status: "closed",
    signal: "test",
    confidence,
    mlProbability: null,
    mlConfidence: null,
    mlDecision: null,
    mlThreshold: null,
    mlModel: null,
    mlFeaturesJson: null,
    explorationTrade: false,
    timestamp: "2026-05-01T14:30:00.000Z",
    closedAt,
    pendingCloseOrderId: null,
    pendingCloseSince: null,
  };
}

describe("strategy evaluator", () => {
  it("returns no evaluation rows when there are zero closed trades", () => {
    const result = buildStrategyEvaluations([], {
      nowIso: "2026-06-20T00:00:00.000Z",
      windowDays: 30,
      minTrades: 10,
    });

    expect(result.evaluations).toEqual([]);
  });

  it("marks a single trade as insufficient sample instead of overreacting", () => {
    const result = buildStrategyEvaluations([
      trade("momentum", 50, "2026-06-10T15:00:00.000Z", 0.92),
    ], {
      nowIso: "2026-06-20T00:00:00.000Z",
      windowDays: 30,
      minTrades: 10,
    });

    expect(result.evaluations).toHaveLength(1);
    expect(result.evaluations[0]!.recommendation).toBe("insufficient_sample");
    expect(result.evaluations[0]!.tradeCount).toBe(1);
  });

  it("recommends disabling strategies with negative rolling performance", () => {
    const trades = [
      ...Array.from({ length: 8 }, (_, index) => trade("momentum", -20, `2026-06-${String(index + 1).padStart(2, "0")}T15:00:00.000Z`)),
      ...Array.from({ length: 3 }, (_, index) => trade("momentum", 10, `2026-06-${String(index + 11).padStart(2, "0")}T15:00:00.000Z`)),
      ...Array.from({ length: 12 }, (_, index) => trade("sentiment", 25, `2026-06-${String(index + 1).padStart(2, "0")}T15:00:00.000Z`)),
    ];

    const result = buildStrategyEvaluations(trades, {
      nowIso: "2026-06-20T00:00:00.000Z",
      windowDays: 30,
      minTrades: 10,
    });

    const momentum = result.evaluations.find((row) => row.strategy === "momentum");
    const sentiment = result.evaluations.find((row) => row.strategy === "sentiment");

    expect(momentum?.recommendation).toBe("disable");
    expect(momentum?.profitFactor).toBeLessThan(0.8);
    expect(sentiment?.recommendation).toBe("increase_allocation");
    expect(sentiment?.profitFactor).toBe(999);
  });

  it("stores threshold adjustment rows when higher confidence buckets perform better", () => {
    const trades = [
      ...Array.from({ length: 6 }, (_, index) => trade("momentum", -15, `2026-06-${String(index + 1).padStart(2, "0")}T15:00:00.000Z`, 0.65)),
      ...Array.from({ length: 6 }, (_, index) => trade("momentum", 20, `2026-06-${String(index + 11).padStart(2, "0")}T15:00:00.000Z`, 0.84)),
    ];

    const result = buildStrategyEvaluations(trades, {
      nowIso: "2026-06-20T00:00:00.000Z",
      windowDays: 30,
      minTrades: 10,
      minBucketTrades: 5,
    });

    const threshold = result.evaluations.find(
      (row) => row.strategy === "momentum" && row.type === "threshold_adjustment",
    );

    expect(threshold?.recommendation).toBe("raise_confidence_threshold");
    expect(threshold?.recommendationReason).toContain("0.80");
    expect(threshold?.profitFactor).toBe(999);
  });
});
