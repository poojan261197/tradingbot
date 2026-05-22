import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  buildCandidateLeaderboard,
  buildEvidenceDiffReport,
} from "./evidence-diff";

async function seedActivation(storage: MemStorage, strategy: string, status = "paper_active") {
  return storage.savePaperStrategyActivation(1, {
    sourceTournamentRunId: 1,
    sourceBacktestRunId: 1,
    strategy,
    status,
    activatedAt: "2026-05-18T12:00:00.000Z",
    updatedAt: "2026-05-18T12:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    activationRationale: "test",
    configSnapshotJson: "{}",
    promotionGateSnapshotJson: "{}",
    latestValidationStatus: "pending",
    notes: null,
  });
}

async function seedReadiness(storage: MemStorage, timestamp: string, candidates: any[], status: string, blockers: string[] = [], missing: string[] = []) {
  return storage.savePortfolioOptimizationHistory(1, {
    timestamp,
    method: "research_live_readiness",
    regime: "research_governance",
    portfolioValue: 0,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({
      generatedAt: timestamp,
      status,
      candidates,
      blockingReasons: blockers,
      missingEvidence: missing,
      evidenceBundle: {
        paperActivationIds: candidates.map((candidate) => candidate.activationId),
        tournamentRunIds: [],
        sweepRunIds: [],
        sweepVariantIds: [],
        paperValidationReportIds: [],
        executionCostProfileId: null,
        orderTelemetrySampleSize: 0,
        portfolioAllocationReportId: null,
        dataQualityReportId: null,
      },
    }),
    expectedReturn: 0,
    expectedRisk: status === "blocked" ? 1 : 0,
    sharpeRatio: 0,
    rationale: status,
  });
}

async function seedDataQuality(storage: MemStorage, timestamp: string, status: "pass" | "warn" | "fail", blockers: string[] = []) {
  return storage.savePortfolioOptimizationHistory(1, {
    timestamp,
    method: "research_data_quality",
    regime: "research_data_quality",
    portfolioValue: 0,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({
      generatedAt: timestamp,
      status,
      blockingReasons: blockers,
      warningReasons: [],
      staleSources: [],
    }),
    expectedReturn: 0,
    expectedRisk: status === "fail" ? 1 : 0,
    sharpeRatio: 0,
    rationale: status,
  });
}

async function seedDaily(storage: MemStorage, timestamp: string, blockers: string[] = [], missing: string[] = []) {
  return storage.savePortfolioOptimizationHistory(1, {
    timestamp,
    method: "research_daily_report",
    regime: "research_operations",
    portfolioValue: 0,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({
      generatedAt: timestamp,
      health: blockers.length ? "blocked" : "healthy",
      blockers,
      missingEvidence: missing,
    }),
    expectedReturn: 0,
    expectedRisk: blockers.length ? 1 : 0,
    sharpeRatio: 0,
    rationale: blockers.join("; ") || "healthy",
  });
}

async function seedPortfolio(storage: MemStorage, timestamp: string, weights: any[], decision = "approved") {
  return storage.savePortfolioOptimizationHistory(1, {
    timestamp,
    method: "research_portfolio_equal_weight",
    regime: "research_paper",
    portfolioValue: 100000,
    cash: 0,
    allocationJson: "{}",
    riskMetricsJson: JSON.stringify({
      generatedAt: timestamp,
      decision,
      weights,
      failureReasons: decision === "approved" ? [] : ["portfolio cap failed"],
    }),
    expectedReturn: 1,
    expectedRisk: 0.05,
    sharpeRatio: 1,
    rationale: decision,
  });
}

async function seedValidation(storage: MemStorage, activationId: number, generatedAt: string, status: string, trades: number, driftPct: number | null, paperExpectancy = 4) {
  return storage.savePaperValidationReport(1, {
    activationId,
    sourceTournamentRunId: 1,
    sourceBacktestRunId: 1,
    strategy: activationId === 1 ? "momentum" : "mean_reversion",
    status,
    paperTradeCount: trades,
    expectedExpectancy: 5,
    paperExpectancy,
    driftPct,
    reportJson: "{}",
    failureReasonsJson: "[]",
    generatedAt,
  });
}

async function seedCostAndTelemetry(storage: MemStorage, timestamp: string, sampleSize = 40) {
  await storage.saveExecutionCostProfile(1, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
    sampleSize,
    avgSlippageBps: 5,
    p50SlippageBps: 4,
    p90SlippageBps: 8,
    p95SlippageBps: 10,
    estimatedSpreadBps: 2,
    rejectRate: 0,
    missedRate: 0,
    generatedAt: timestamp,
    payloadJson: JSON.stringify({ observationSource: "broker_order_telemetry" }),
  });
  await storage.upsertPaperOrderTelemetry(1, {
    brokerOrderId: `order-${timestamp}`,
    clientOrderId: null,
    signalTimestamp: timestamp,
    submittedAt: timestamp,
    acceptedAt: null,
    filledAt: timestamp,
    canceledAt: null,
    rejectedAt: null,
    symbol: "AAPL",
    side: "buy",
    requestedQty: 1,
    filledQty: 1,
    requestedPrice: 100,
    notionalPrice: 100,
    avgFillPrice: 100.05,
    orderType: "market",
    timeInForce: "day",
    status: "filled",
    rejectionReason: null,
    cancelReason: null,
    relatedTradeId: null,
    strategy: "momentum",
    configJson: "{}",
    activationId: 1,
    macroRegime: "risk_on",
    eventContextJson: "{}",
    rawBrokerPayloadJson: "{}",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function candidate(activationId: number, strategy: string, status: string, trades: number, blockers: string[] = []) {
  return {
    activationId,
    strategy,
    status,
    evidence: {},
    metrics: {
      paperValidationStatus: status === "ready_for_review" ? "passed" : "pending",
      paperTrades: trades,
      expectedExpectancy: 5,
      paperExpectancy: 4,
      telemetrySamples: 40,
      executionCostSamples: 40,
      portfolioDecision: "approved",
    },
    missingEvidence: [],
    blockingReasons: blockers,
    warningReasons: trades < 20 ? [`paper trade sample ${trades} < 20`] : [],
  };
}

describe("research evidence diff and leaderboard", () => {
  it("detects readiness improvement", async () => {
    const storage = new MemStorage();
    const activation = await seedActivation(storage, "momentum");
    await seedReadiness(storage, "2026-05-18T12:00:00.000Z", [candidate(activation.id, "momentum", "blocked", 10, ["old blocker"])], "blocked", ["old blocker"]);
    await seedReadiness(storage, "2026-05-19T12:00:00.000Z", [candidate(activation.id, "momentum", "ready_for_review", 30)], "ready_for_review");
    await seedDataQuality(storage, "2026-05-18T12:00:00.000Z", "pass");
    await seedDataQuality(storage, "2026-05-19T12:00:00.000Z", "pass");
    await seedDaily(storage, "2026-05-18T12:00:00.000Z", ["old blocker"]);
    await seedDaily(storage, "2026-05-19T12:00:00.000Z");

    const report = await buildEvidenceDiffReport(storage, 1);

    expect(report.trendStatus).toBe("improving");
    expect(report.changes.blockersRemoved).toContain("old blocker");
    expect(report.changes.readinessStatus.current).toBe("ready_for_review");
  });

  it("detects readiness degradation", async () => {
    const storage = new MemStorage();
    const activation = await seedActivation(storage, "momentum");
    await seedReadiness(storage, "2026-05-18T12:00:00.000Z", [candidate(activation.id, "momentum", "ready_for_review", 30)], "ready_for_review");
    await seedReadiness(storage, "2026-05-19T12:00:00.000Z", [candidate(activation.id, "momentum", "blocked", 30, ["new blocker"])], "blocked", ["new blocker"]);

    const report = await buildEvidenceDiffReport(storage, 1);

    expect(report.trendStatus).toBe("blocked");
    expect(report.changes.blockersAdded).toContain("new blocker");
  });

  it("detects blockers added and removed", async () => {
    const storage = new MemStorage();
    const activation = await seedActivation(storage, "momentum");
    await seedReadiness(storage, "2026-05-18T12:00:00.000Z", [candidate(activation.id, "momentum", "blocked", 5, ["removed"])], "blocked", ["removed"]);
    await seedReadiness(storage, "2026-05-19T12:00:00.000Z", [candidate(activation.id, "momentum", "blocked", 5, ["added"])], "blocked", ["added"]);

    const report = await buildEvidenceDiffReport(storage, 1);

    expect(report.changes.blockersAdded).toContain("added");
    expect(report.changes.blockersRemoved).toContain("removed");
  });

  it("ranks passing candidates above blocked candidates", async () => {
    const storage = new MemStorage();
    const good = await seedActivation(storage, "momentum");
    const bad = await seedActivation(storage, "mean_reversion");
    await seedReadiness(storage, "2026-05-19T12:00:00.000Z", [
      candidate(good.id, "momentum", "ready_for_review", 35),
      candidate(bad.id, "mean_reversion", "blocked", 35, ["paper validation failed"]),
    ], "blocked", ["paper validation failed"]);
    await seedDataQuality(storage, "2026-05-19T12:00:00.000Z", "pass");
    await seedPortfolio(storage, "2026-05-19T12:00:00.000Z", [
      { activationId: good.id, strategy: "momentum", weight: 1, maxDrawdownPct: 0.03, executionCostAdjustedExpectancy: 8 },
    ]);
    await seedValidation(storage, good.id, "2026-05-19T12:00:00.000Z", "passed", 35, -0.05, 8);
    await seedValidation(storage, bad.id, "2026-05-19T12:00:00.000Z", "failed", 35, -0.8, -2);
    await seedCostAndTelemetry(storage, "2026-05-19T12:00:00.000Z");

    const leaderboard = await buildCandidateLeaderboard(storage, 1);

    expect(leaderboard.entries[0]?.activationId).toBe(good.id);
    expect(leaderboard.entries.at(-1)?.activationId).toBe(bad.id);
  });

  it("marks insufficient data candidates as needs_more_data", async () => {
    const storage = new MemStorage();
    const activation = await seedActivation(storage, "momentum");
    await seedReadiness(storage, "2026-05-19T12:00:00.000Z", [candidate(activation.id, "momentum", "needs_more_paper_data", 3)], "needs_more_paper_data");
    await seedValidation(storage, activation.id, "2026-05-19T12:00:00.000Z", "pending", 3, null);

    const leaderboard = await buildCandidateLeaderboard(storage, 1);

    expect(leaderboard.entries[0]?.trendStatus).toBe("needs_more_data");
  });

  it("keeps blocked candidates below passing candidates even with trade samples", async () => {
    const storage = new MemStorage();
    const passing = await seedActivation(storage, "momentum");
    const blocked = await seedActivation(storage, "mean_reversion");
    await seedReadiness(storage, "2026-05-19T12:00:00.000Z", [
      candidate(passing.id, "momentum", "ready_for_review", 25),
      candidate(blocked.id, "mean_reversion", "blocked", 100, ["data quality failed"]),
    ], "blocked", ["data quality failed"]);
    await seedValidation(storage, passing.id, "2026-05-19T12:00:00.000Z", "passed", 25, -0.1);
    await seedValidation(storage, blocked.id, "2026-05-19T12:00:00.000Z", "passed", 100, -0.1);

    const leaderboard = await buildCandidateLeaderboard(storage, 1);

    expect(leaderboard.entries[0]?.activationId).toBe(passing.id);
  });

  it("does not call live/order paths", async () => {
    const storage = new MemStorage();
    const placeOrder = vi.fn();
    await seedActivation(storage, "momentum");

    await buildEvidenceDiffReport(Object.assign(storage, { placeOrder }) as any, 1);
    await buildCandidateLeaderboard(Object.assign(storage, { placeOrder }) as any, 1);

    expect(placeOrder).not.toHaveBeenCalled();
  });
});
