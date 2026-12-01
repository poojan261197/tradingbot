import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  buildLiveReadinessReport,
  runLiveReadinessReport,
  type LiveReadinessGates,
} from "./live-readiness";
import type { MacroRegimePerformance, StrategyTournamentEntry, StrategyTournamentReport } from "./tournament";
import type { PaperOutcomeDriftReport } from "./paper-outcome-drift";

const gates: LiveReadinessGates = {
  minPaperTrades: 3,
  minExecutionCostSamples: 3,
  minTelemetrySamples: 3,
  requireTelemetry: true,
  requirePortfolioApproval: true,
};

function bucket(tradeCount: number, expectancy: number): MacroRegimePerformance {
  return {
    tradeCount,
    totalNetPnL: tradeCount * expectancy,
    winRate: expectancy >= 0 ? 0.6 : 0.3,
    profitFactor: expectancy >= 0 ? 1.5 : 0.7,
    expectancy,
    profitContributionPct: tradeCount > 0 ? 1 : 0,
  };
}

function tournamentEntry(overrides: Partial<StrategyTournamentEntry> = {}): StrategyTournamentEntry {
  return {
    strategy: "momentum",
    promotionStatus: "paper_candidate",
    rankScore: 2,
    totalTrades: 40,
    winRate: 0.6,
    profitFactor: 1.5,
    expectancy: 10,
    maxDrawdown: 100,
    maxDrawdownPct: 0.05,
    sharpeLikeScore: 1.2,
    averageHoldBars: 4,
    exposureTimePct: 0.25,
    slippageAdjustedPnL: 400,
    positiveWalkForwardFolds: 3,
    totalWalkForwardFolds: 4,
    paperVsBacktestDriftPct: null,
    executionCostModel: {
      requestedMode: "paper_calibrated",
      mode: "paper_calibrated",
      source: "paper",
      slippageBps: 25,
      profileId: 1,
      sampleSize: 10,
      fallbackReason: null,
    },
    bySymbol: {
      AAPL: { tradeCount: 40, winRate: 0.6, totalNetPnL: 400, expectancy: 10, profitFactor: 1.5 },
    },
    byRegime: {},
    byMacroRegime: {
      risk_on: bucket(20, 12),
      neutral: bucket(15, 8),
      risk_off: bucket(5, 3),
      unknown: bucket(0, 0),
    },
    allowedMacroRegimes: ["risk_on", "neutral", "risk_off"],
    byEventContext: {
      earnings_window: bucket(0, 0),
      non_earnings_window: bucket(40, 10),
      pre_earnings: bucket(0, 0),
      post_earnings: bucket(0, 0),
      none: bucket(40, 10),
      macro_event_day: bucket(4, 4),
      normal_day: bucket(36, 11),
      risk_low: bucket(0, 0),
      risk_medium: bucket(0, 0),
      risk_high: bucket(4, 4),
      risk_none: bucket(36, 11),
    },
    byHour: {},
    failureReasons: [],
    decision: "Eligible for paper candidate because all gates passed.",
    ...overrides,
  };
}

function tournamentReport(entry: StrategyTournamentEntry): StrategyTournamentReport {
  return {
    generatedAt: "2026-05-01T00:00:00.000Z",
    gates: {
      minTrades: 30,
      minWinRate: 0.48,
      minProfitFactor: 1.15,
      minExpectancy: 0.01,
      maxDrawdownPct: 0.12,
      minPositiveFoldRatio: 0.6,
      minPositiveFolds: 2,
      rejectNegativeRiskOff: true,
      minEarningsWindowExpectancy: 0,
    },
    executionCostModel: entry.executionCostModel,
    entries: [entry],
    winner: entry,
    notes: [],
  };
}

function driftReport(params: {
  activationId: number;
  tournamentRunId: number;
  paperTrades: number;
  status?: "pending" | "passed" | "failed" | "quarantined";
  sweepRunId?: number | null;
  sweepVariantId?: number | null;
}): PaperOutcomeDriftReport {
  return {
    generatedAt: "2026-05-10T00:00:00.000Z",
    status: params.status ?? "passed",
    activation: {
      id: params.activationId,
      strategy: "momentum",
      sourceTournamentRunId: params.tournamentRunId,
      sourceBacktestRunId: 77,
      sweepRunId: params.sweepRunId ?? null,
      sweepVariantId: params.sweepVariantId ?? null,
    },
    gates: {
      minPaperTrades: 3,
      maxExpectancyDriftPct: 0.5,
      maxPaperDrawdownPct: 0.1,
      minPaperProfitFactor: 1.1,
    },
    paper: {
      tradeCount: params.paperTrades,
      winRate: 0.6,
      profitFactor: 1.4,
      expectancy: 8,
      maxDrawdown: 10,
      maxDrawdownPct: 0.04,
      totalNetPnL: params.paperTrades * 8,
      avgSlippagePct: null,
      fillIssues: 0,
    },
    expected: {
      tradeCount: 40,
      winRate: 0.6,
      profitFactor: 1.5,
      expectancy: 10,
      maxDrawdownPct: 0.05,
      byMacroRegime: tournamentEntry().byMacroRegime,
      byEventContext: tournamentEntry().byEventContext,
    },
    drift: {
      expectancyDriftPct: -0.2,
      profitFactorDelta: -0.1,
      winRateDelta: 0,
      byMacroRegime: {
        risk_on: { expectedExpectancy: 12, paperExpectancy: 8, driftPct: -0.33, paperTradeCount: params.paperTrades },
        neutral: { expectedExpectancy: 8, paperExpectancy: 0, driftPct: null, paperTradeCount: 0 },
        risk_off: { expectedExpectancy: 3, paperExpectancy: 0, driftPct: null, paperTradeCount: 0 },
        unknown: { expectedExpectancy: 0, paperExpectancy: 0, driftPct: null, paperTradeCount: 0 },
      },
      byEventContext: {},
    },
    attributedTrades: [],
    failureReasons: [],
    decision: "Paper validation passed.",
  };
}

async function seedBase(storage: MemStorage, options: {
  paperTrades?: number;
  validationStatus?: "pending" | "passed" | "failed" | "quarantined";
  activationStatus?: string;
  missingTournament?: boolean;
  withSweep?: boolean;
  portfolioDecision?: "approved" | "blocked" | "empty";
  telemetrySamples?: number;
  costSamples?: number;
  dataQualityStatus?: "pass" | "warn" | "fail";
} = {}) {
  let tournamentId = 999;
  let sweepRunId: number | null = null;
  let sweepVariantId: number | null = null;
  if (!options.missingTournament) {
    const tournament = await storage.saveStrategyTournamentRun(1, {
      name: "readiness tournament",
      status: "completed",
      configJson: JSON.stringify({ sourceRunId: 77 }),
      reportJson: JSON.stringify(tournamentReport(tournamentEntry())),
      failureReasonsJson: "{}",
      createdAt: "2026-05-01T00:00:00.000Z",
      completedAt: "2026-05-01T00:10:00.000Z",
    });
    tournamentId = tournament.id;
  }
  if (options.withSweep) {
    const sweep = await storage.createStrategySweepRun(1, {
      name: "readiness sweep",
      status: "completed",
      strategy: "momentum",
      symbolsJson: JSON.stringify(["AAPL"]),
      startDate: "2026-01-01",
      endDate: "2026-05-01",
      configGridJson: "{}",
      totalVariants: 1,
      completedVariants: 1,
      failureReason: null,
      createdAt: "2026-05-01T00:00:00.000Z",
      updatedAt: "2026-05-01T00:00:00.000Z",
    });
    const variant = await storage.createStrategySweepVariant(1, {
      sweepRunId: sweep.id,
      variantIndex: 1,
      strategy: "momentum",
      configJson: "{}",
      backtestRunId: 77,
      tournamentRunId: tournamentId,
      rank: 1,
      promotionDecision: "paper_candidate",
      failureReasonsJson: "[]",
      aggregateMetricsJson: "{}",
      macroRegimeMetricsJson: "{}",
      status: "completed",
      errorMessage: null,
      createdAt: "2026-05-01T00:00:00.000Z",
      updatedAt: "2026-05-01T00:00:00.000Z",
    });
    sweepRunId = sweep.id;
    sweepVariantId = variant.id;
  }
  const activation = await storage.savePaperStrategyActivation(1, {
    sourceTournamentRunId: tournamentId,
    sourceBacktestRunId: 77,
    strategy: "momentum",
    status: options.activationStatus ?? "paper_active",
    activatedAt: "2026-05-02T00:00:00.000Z",
    updatedAt: "2026-05-02T00:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    activationRationale: "passed",
    configSnapshotJson: JSON.stringify({ paperOnly: true }),
    promotionGateSnapshotJson: JSON.stringify({ gates: "passed" }),
    latestValidationStatus: options.validationStatus ?? "passed",
    notes: null,
  });
  const report = driftReport({
    activationId: activation.id,
    tournamentRunId: tournamentId,
    paperTrades: options.paperTrades ?? 5,
    status: options.validationStatus ?? "passed",
    sweepRunId,
    sweepVariantId,
  });
  await storage.savePaperValidationReport(1, {
    activationId: activation.id,
    sourceTournamentRunId: tournamentId,
    sourceBacktestRunId: 77,
    strategy: "momentum",
    status: options.validationStatus ?? "passed",
    paperTradeCount: options.paperTrades ?? 5,
    expectedExpectancy: 10,
    paperExpectancy: 8,
    driftPct: -0.2,
    reportJson: JSON.stringify(report),
    failureReasonsJson: "[]",
    generatedAt: "2026-05-10T00:00:00.000Z",
  });
  await storage.saveExecutionCostProfile(1, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
    sampleSize: options.costSamples ?? 5,
    avgSlippageBps: 12,
    p50SlippageBps: 10,
    p90SlippageBps: 18,
    p95SlippageBps: 22,
    estimatedSpreadBps: 6,
    rejectRate: 0,
    missedRate: 0,
    generatedAt: "2026-05-11T00:00:00.000Z",
    payloadJson: "{}",
  });
  for (let index = 0; index < (options.telemetrySamples ?? 5); index += 1) {
    await storage.upsertPaperOrderTelemetry(1, {
      brokerOrderId: `ready-${index}`,
      clientOrderId: null,
      signalTimestamp: "2026-05-10T14:29:55.000Z",
      submittedAt: "2026-05-10T14:30:00.000Z",
      acceptedAt: null,
      filledAt: "2026-05-10T14:30:05.000Z",
      canceledAt: null,
      rejectedAt: null,
      symbol: "AAPL",
      side: "buy",
      requestedQty: 10,
      filledQty: 10,
      requestedPrice: 100,
      notionalPrice: 100,
      avgFillPrice: 100.1,
      orderType: "limit",
      timeInForce: "day",
      status: "filled",
      rejectionReason: null,
      cancelReason: null,
      relatedTradeId: null,
      strategy: "momentum",
      configJson: "{}",
      activationId: activation.id,
      macroRegime: "risk_on",
      eventContextJson: JSON.stringify(["normal_day"]),
      rawBrokerPayloadJson: "{}",
      createdAt: "2026-05-10T14:30:00.000Z",
      updatedAt: "2026-05-10T14:30:05.000Z",
    });
  }
  await storage.savePortfolioOptimizationHistory(1, {
    timestamp: "2026-05-12T00:00:00.000Z",
    method: "research_portfolio_equal_weight",
    regime: "research_paper",
    portfolioValue: 100000,
    cash: 0,
    allocationJson: JSON.stringify({ [activation.id]: { strategy: "momentum", weight: 1 } }),
    riskMetricsJson: JSON.stringify({
      generatedAt: "2026-05-12T00:00:00.000Z",
      decision: options.portfolioDecision ?? "approved",
      weights: [{ activationId: activation.id, strategy: "momentum", weight: 1 }],
      failureReasons: options.portfolioDecision === "blocked" ? ["drawdown cap failed"] : [],
    }),
    expectedReturn: 8,
    expectedRisk: 0.05,
    sharpeRatio: 1,
    rationale: "fixture",
  });
  await storage.savePortfolioOptimizationHistory(1, {
    timestamp: "2026-05-12T00:05:00.000Z",
    method: "research_data_quality",
    regime: "research_data_quality",
    portfolioValue: 0,
    cash: 0,
    allocationJson: JSON.stringify({ status: options.dataQualityStatus ?? "pass" }),
    riskMetricsJson: JSON.stringify({
      generatedAt: "2026-05-12T00:05:00.000Z",
      status: options.dataQualityStatus ?? "pass",
      blockingReasons: options.dataQualityStatus === "fail" ? ["AAPL missing bars"] : [],
      warningReasons: options.dataQualityStatus === "warn" ? ["macro stale"] : [],
      staleSources: options.dataQualityStatus === "warn" ? ["macro_regime"] : [],
    }),
    expectedReturn: 0,
    expectedRisk: options.dataQualityStatus === "fail" ? 1 : 0,
    sharpeRatio: 0,
    rationale: "fixture data quality",
  });
  return { activation, tournamentId, sweepRunId, sweepVariantId };
}

describe("live-readiness governance report", () => {
  it("blocks readiness when tournament evidence is missing", async () => {
    const storage = new MemStorage();
    await seedBase(storage, { missingTournament: true });

    const report = await buildLiveReadinessReport(storage, 1, { gates });

    expect(report.status).toBe("not_ready");
    expect(report.missingEvidence).toContain("missing tournament run");
  });

  it("returns needs_more_paper_data when paper sample is insufficient", async () => {
    const storage = new MemStorage();
    await seedBase(storage, { paperTrades: 1 });

    const report = await buildLiveReadinessReport(storage, 1, { gates });

    expect(report.status).toBe("needs_more_paper_data");
    expect(report.warningReasons.some((reason) => reason.includes("paper trade sample"))).toBe(true);
  });

  it("blocks readiness when paper validation failed", async () => {
    const storage = new MemStorage();
    await seedBase(storage, { validationStatus: "failed", activationStatus: "failed_validation" });

    const report = await buildLiveReadinessReport(storage, 1, { gates });

    expect(report.status).toBe("blocked");
    expect(report.blockingReasons.some((reason) => reason.includes("failed validation"))).toBe(true);
  });

  it("blocks readiness while paper validation is still pending", async () => {
    const storage = new MemStorage();
    await seedBase(storage, { validationStatus: "pending" });

    const report = await buildLiveReadinessReport(storage, 1, { gates });

    expect(report.status).toBe("blocked");
    expect(report.blockingReasons.some((reason) => reason.includes("explicit passed result is required"))).toBe(true);
  });

  it("warns instead of blocks for missing telemetry when configured", async () => {
    const storage = new MemStorage();
    await seedBase(storage, { telemetrySamples: 0 });

    const report = await buildLiveReadinessReport(storage, 1, {
      gates: { ...gates, requireTelemetry: false },
    });

    expect(report.status).toBe("ready_for_review");
    expect(report.warningReasons.some((reason) => reason.includes("order telemetry sample size"))).toBe(true);
  });

  it("returns ready_for_review when the full evidence bundle passes", async () => {
    const storage = new MemStorage();
    const { activation, tournamentId, sweepRunId, sweepVariantId } = await seedBase(storage, { withSweep: true });

    const result = await runLiveReadinessReport(storage, 1, {
      gates,
      generatedAt: "2026-05-18T00:00:00.000Z",
    });

    expect(result.report.status).toBe("ready_for_review");
    expect(result.report.evidenceBundle.paperActivationIds).toEqual([activation.id]);
    expect(result.report.evidenceBundle.tournamentRunIds).toEqual([tournamentId]);
    expect(result.report.evidenceBundle.sweepRunIds).toEqual([sweepRunId]);
    expect(result.report.evidenceBundle.sweepVariantIds).toEqual([sweepVariantId]);
    expect(result.row.method).toBe("research_live_readiness");
  });

  it("blocks quarantined candidates", async () => {
    const storage = new MemStorage();
    await seedBase(storage, { validationStatus: "quarantined" });

    const report = await buildLiveReadinessReport(storage, 1, { gates });

    expect(report.status).toBe("blocked");
    expect(report.blockingReasons.some((reason) => reason.includes("quarantined"))).toBe(true);
  });

  it("blocks readiness when data quality failed", async () => {
    const storage = new MemStorage();
    await seedBase(storage, { dataQualityStatus: "fail" });

    const report = await buildLiveReadinessReport(storage, 1, { gates });

    expect(report.status).toBe("blocked");
    expect(report.blockingReasons.some((reason) => reason.includes("data quality failed"))).toBe(true);
  });

  it("does not call live broker/order paths", async () => {
    const storage = new MemStorage();
    const orderSpy = vi.fn();
    await seedBase(storage);

    await runLiveReadinessReport(Object.assign(storage, { placeOrder: orderSpy }) as any, 1, { gates });

    expect(orderSpy).not.toHaveBeenCalled();
  });
});
