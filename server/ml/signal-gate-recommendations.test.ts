import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import { buildSignalGateRecommendationReport } from "./signal-gate-recommendations";

const NOW = "2026-05-21T16:00:00.000Z";

async function seedSignal(
  storage: MemStorage,
  overrides: Partial<Parameters<MemStorage["createSignal"]>[0]> = {},
) {
  return storage.createSignal({
    symbol: "AAPL",
    baseSymbol: "AAPL",
    assetType: "stock",
    strategy: "mean_reversion_long",
    direction: "bullish",
    strength: 0.72,
    rawDirection: null,
    rawStrength: null,
    status: "execution_blocked",
    reason: "EXECUTION BLOCKED: Paper activation gate requires paper_active strategy.",
    mlProbability: null,
    mlConfidence: null,
    mlDecision: null,
    mlThreshold: null,
    mlModel: null,
    referencePrice: 100,
    featureSnapshotJson: null,
    shadowSnapshotJson: null,
    outcomeSummaryJson: "[]",
    outcomePrimaryLabel: "correct",
    outcomePrimaryReturnPct: 0.02,
    mfePct: 0.03,
    maePct: -0.004,
    outcomeResolvedAt: NOW,
    timestamp: "2026-05-21T14:00:00.000Z",
    ...overrides,
  }, 1);
}

describe("signal gate recommendations", () => {
  it("recommends a research sweep when a blocked gate has enough favorable clear outcomes", async () => {
    const storage = new MemStorage();
    for (let index = 0; index < 7; index += 1) {
      await seedSignal(storage, { symbol: `AAPL${index}`, outcomePrimaryLabel: "correct", outcomePrimaryReturnPct: 0.01 + index * 0.001 });
    }
    for (let index = 0; index < 2; index += 1) {
      await seedSignal(storage, { symbol: `MSFT${index}`, outcomePrimaryLabel: "incorrect", outcomePrimaryReturnPct: -0.004 });
    }

    const report = await buildSignalGateRecommendationReport(storage, 1, {
      minClearSamples: 5,
      generatedAt: NOW,
    });

    expect(report.summary.createSweep).toBe(1);
    expect(report.recommendations[0]).toEqual(expect.objectContaining({
      strategy: "mean_reversion_long",
      action: "create_research_sweep",
      confidence: "low",
    }));
    expect(report.recommendations[0]?.suggestedSweep?.preset).toBe("mean_reversion_long_guarded");
  });

  it("recommends keeping a gate when blocked clear signals are mostly bad", async () => {
    const storage = new MemStorage();
    for (let index = 0; index < 6; index += 1) {
      await seedSignal(storage, {
        strategy: "momentum",
        outcomePrimaryLabel: "incorrect",
        outcomePrimaryReturnPct: -0.012,
        reason: "EXECUTION BLOCKED: Symbol cooldown active.",
      });
    }
    await seedSignal(storage, {
      strategy: "momentum",
      outcomePrimaryLabel: "correct",
      outcomePrimaryReturnPct: 0.002,
      reason: "EXECUTION BLOCKED: Symbol cooldown active.",
    });

    const report = await buildSignalGateRecommendationReport(storage, 1, {
      minClearSamples: 5,
      generatedAt: NOW,
    });

    expect(report.summary.keepGate).toBe(1);
    expect(report.recommendations[0]).toEqual(expect.objectContaining({
      strategy: "momentum",
      blockReason: "Symbol cooldown",
      action: "keep_gate",
    }));
  });

  it("asks for more data when sample size is too small", async () => {
    const storage = new MemStorage();
    await seedSignal(storage, { outcomePrimaryLabel: "correct", outcomePrimaryReturnPct: 0.02 });
    await seedSignal(storage, { outcomePrimaryLabel: "incorrect", outcomePrimaryReturnPct: -0.01 });

    const report = await buildSignalGateRecommendationReport(storage, 1, {
      minClearSamples: 5,
      generatedAt: NOW,
    });

    expect(report.summary.collectMoreData).toBe(1);
    expect(report.recommendations[0]?.action).toBe("collect_more_data");
  });
});
