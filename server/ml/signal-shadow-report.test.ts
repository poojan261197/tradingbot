import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import { buildSignalShadowReport } from "./signal-shadow-report";

const NOW = "2026-05-21T14:00:00.000Z";

async function seedSignal(
  storage: MemStorage,
  overrides: Partial<Parameters<MemStorage["createSignal"]>[0]> = {},
) {
  return storage.createSignal({
    symbol: "AAPL",
    baseSymbol: "AAPL",
    assetType: "stock",
    strategy: "momentum",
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
    outcomePrimaryReturnPct: 0.021,
    mfePct: 0.03,
    maePct: -0.004,
    outcomeResolvedAt: NOW,
    timestamp: "2026-05-21T13:00:00.000Z",
    ...overrides,
  });
}

describe("signal shadow report", () => {
  it("surfaces blocked signals that would have worked as missed opportunities", async () => {
    const storage = new MemStorage();
    await seedSignal(storage, { symbol: "MSFT", strategy: "mean_reversion", outcomePrimaryReturnPct: 0.034 });
    await seedSignal(storage, {
      symbol: "NVDA",
      status: "executed",
      reason: "Executed paper order.",
      outcomePrimaryLabel: "incorrect",
      outcomePrimaryReturnPct: -0.012,
    });

    const report = await buildSignalShadowReport(storage, 1, { generatedAt: NOW });

    expect(report.totalResolved).toBe(2);
    expect(report.topMissedOpportunities).toHaveLength(1);
    expect(report.topMissedOpportunities[0]?.symbol).toBe("MSFT");
    expect(report.topMissedOpportunities[0]?.normalizedReason).toBe("Paper activation gate");
  });

  it("uses clear signals for correct rate so neutral noise does not dominate", async () => {
    const storage = new MemStorage();
    await seedSignal(storage, { outcomePrimaryLabel: "correct", outcomePrimaryReturnPct: 0.02 });
    await seedSignal(storage, { symbol: "MSFT", outcomePrimaryLabel: "incorrect", outcomePrimaryReturnPct: -0.01 });
    await seedSignal(storage, { symbol: "SPY", outcomePrimaryLabel: "neutral", outcomePrimaryReturnPct: 0.0002 });
    await seedSignal(storage, { symbol: "QQQ", outcomePrimaryLabel: "neutral", outcomePrimaryReturnPct: -0.0001 });

    const report = await buildSignalShadowReport(storage, 1, { generatedAt: NOW });

    expect(report.clearResolved).toBe(2);
    expect(report.neutralResolved).toBe(2);
    expect(report.overall.correctRate).toBe(0.5);
  });

  it("keeps bearish signal returns direction-adjusted", async () => {
    const storage = new MemStorage();
    await seedSignal(storage, {
      symbol: "TSLA",
      direction: "bearish",
      outcomePrimaryLabel: "correct",
      outcomePrimaryReturnPct: -0.018,
    });

    const report = await buildSignalShadowReport(storage, 1, { generatedAt: NOW });

    expect(report.overall.avgDirectionalReturnPct).toBe(0.018);
    expect(report.topMissedOpportunities[0]?.directionalReturnPct).toBe(0.018);
  });

  it("treats disabled options signals with raw direction as shadow-actionable", async () => {
    const storage = new MemStorage();
    await seedSignal(storage, {
      symbol: "AAPL",
      strategy: "options",
      direction: "neutral",
      rawDirection: "bearish",
      status: "filtered",
      reason: "FILTERED: Options master lock: set OPTIONS_MASTER_ENABLE=true to enable. Buy puts.",
      outcomePrimaryLabel: "correct",
      outcomePrimaryReturnPct: -0.015,
    });

    const report = await buildSignalShadowReport(storage, 1, {
      statuses: ["filtered"],
      strategies: ["options"],
      actionableOnly: true,
      generatedAt: NOW,
    });

    expect(report.totalResolved).toBe(1);
    expect(report.byStrategy).toEqual([expect.objectContaining({ key: "options", total: 1, correctRate: 1 })]);
    expect(report.topMissedOpportunities[0]).toEqual(expect.objectContaining({
      strategy: "options",
      direction: "bearish",
      directionalReturnPct: 0.015,
      normalizedReason: "Options master lock",
    }));
  });

  it("can filter to actionable statuses and strategies", async () => {
    const storage = new MemStorage();
    await seedSignal(storage, { strategy: "momentum", status: "execution_blocked" });
    await seedSignal(storage, { symbol: "MSFT", strategy: "sentiment", status: "filtered" });
    await seedSignal(storage, { symbol: "SPY", strategy: "momentum", status: "candidate", direction: "neutral" });

    const report = await buildSignalShadowReport(storage, 1, {
      statuses: ["execution_blocked"],
      strategies: ["momentum"],
      actionableOnly: true,
      generatedAt: NOW,
    });

    expect(report.totalResolved).toBe(1);
    expect(report.byStrategy).toEqual([expect.objectContaining({ key: "momentum", total: 1 })]);
  });
});
