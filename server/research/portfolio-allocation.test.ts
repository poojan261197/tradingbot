import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  buildPortfolioAllocationReport,
  runPaperPortfolioAllocation,
  type PortfolioAllocationCandidate,
} from "./portfolio-allocation";
import type {
  MacroRegimePerformance,
  StrategyTournamentEntry,
  StrategyTournamentReport,
} from "./tournament";
import type { AttributedPaperTrade, PaperOutcomeDriftReport } from "./paper-outcome-drift";

function bucket(tradeCount: number, expectancy: number): MacroRegimePerformance {
  return {
    tradeCount,
    totalNetPnL: tradeCount * expectancy,
    winRate: expectancy >= 0 ? 0.6 : 0.3,
    profitFactor: expectancy >= 0 ? 1.4 : 0.7,
    expectancy,
    profitContributionPct: tradeCount > 0 ? 1 : 0,
  };
}

function eventBuckets(trades = 40) {
  return {
    earnings_window: bucket(0, 0),
    non_earnings_window: bucket(trades, 8),
    pre_earnings: bucket(0, 0),
    post_earnings: bucket(0, 0),
    none: bucket(trades, 8),
    macro_event_day: bucket(4, 2),
    normal_day: bucket(trades - 4, 9),
    risk_low: bucket(0, 0),
    risk_medium: bucket(0, 0),
    risk_high: bucket(4, 2),
    risk_none: bucket(trades - 4, 9),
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
    maxDrawdown: 80,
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
      profileId: 7,
      sampleSize: 50,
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
    byEventContext: eventBuckets(40),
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
    },
    executionCostModel: entry.executionCostModel,
    entries: [entry],
    winner: entry,
    notes: [],
  };
}

function paperTrade(id: number, activationId: number, pnl: number, strategy = "momentum"): AttributedPaperTrade {
  return {
    tradeId: id,
    activationId,
    sweepRunId: null,
    sweepVariantId: null,
    tournamentRunId: 1,
    sourceBacktestRunId: 77,
    strategy,
    symbol: strategy === "breakout" ? "MSFT" : "AAPL",
    entryTime: `2026-05-0${id}T14:30:00.000Z`,
    exitTime: `2026-05-0${id}T15:00:00.000Z`,
    pnl,
    macroRegime: "risk_on",
    eventContexts: ["normal_day", "non_earnings_window", "risk_none"],
    slippagePct: null,
    fillIssue: null,
  };
}

function driftReport(params: {
  activationId: number;
  strategy: string;
  expectancy: number;
  trades: AttributedPaperTrade[];
}): PaperOutcomeDriftReport {
  return {
    generatedAt: "2026-05-10T00:00:00.000Z",
    status: "passed",
    activation: {
      id: params.activationId,
      strategy: params.strategy,
      sourceTournamentRunId: 1,
      sourceBacktestRunId: 77,
      sweepRunId: null,
      sweepVariantId: null,
    },
    gates: {
      minPaperTrades: 2,
      maxExpectancyDriftPct: 0.5,
      maxPaperDrawdownPct: 0.2,
      minPaperProfitFactor: 1,
    },
    paper: {
      tradeCount: params.trades.length,
      winRate: 0.6,
      profitFactor: 1.5,
      expectancy: params.expectancy,
      maxDrawdown: 5,
      maxDrawdownPct: 0.03,
      totalNetPnL: params.trades.reduce((sum, trade) => sum + trade.pnl, 0),
      avgSlippagePct: null,
      fillIssues: 0,
    },
    expected: {
      tradeCount: 40,
      winRate: 0.6,
      profitFactor: 1.5,
      expectancy: 10,
      maxDrawdownPct: 0.05,
      byMacroRegime: tournamentEntry({ strategy: params.strategy }).byMacroRegime,
      byEventContext: tournamentEntry({ strategy: params.strategy }).byEventContext,
    },
    drift: {
      expectancyDriftPct: 0,
      profitFactorDelta: 0,
      winRateDelta: 0,
      byMacroRegime: {
        risk_on: { expectedExpectancy: 12, paperExpectancy: params.expectancy, driftPct: 0, paperTradeCount: params.trades.length },
        neutral: { expectedExpectancy: 8, paperExpectancy: 0, driftPct: null, paperTradeCount: 0 },
        risk_off: { expectedExpectancy: 3, paperExpectancy: 0, driftPct: null, paperTradeCount: 0 },
        unknown: { expectedExpectancy: 0, paperExpectancy: 0, driftPct: null, paperTradeCount: 0 },
      },
      byEventContext: {},
    },
    attributedTrades: params.trades,
    failureReasons: [],
    decision: "Paper validation passed.",
  };
}

function candidate(overrides: Partial<PortfolioAllocationCandidate> = {}): PortfolioAllocationCandidate {
  const entry = tournamentEntry({ strategy: overrides.strategy ?? "momentum" });
  return {
    activationId: 1,
    strategy: entry.strategy,
    sourceTournamentRunId: 1,
    sourceBacktestRunId: 77,
    sweepRunId: null,
    sweepVariantId: null,
    status: "paper_active",
    expectedExpectancy: entry.expectancy,
    expectedProfitFactor: entry.profitFactor,
    expectedWinRate: entry.winRate,
    expectedMaxDrawdownPct: entry.maxDrawdownPct,
    expectedTradeCount: entry.totalTrades,
    paperExpectancy: 9,
    paperProfitFactor: 1.4,
    paperWinRate: 0.58,
    paperTradeCount: 4,
    realizedPaperReturn: 36,
    executionCostAdjustedExpectancy: 9.75,
    executionCostModel: entry.executionCostModel,
    bySymbol: entry.bySymbol,
    byMacroRegime: entry.byMacroRegime,
    byEventContext: entry.byEventContext,
    attributedTrades: [paperTrade(1, 1, 10), paperTrade(2, 1, -3), paperTrade(3, 1, 8)],
    configSnapshot: {},
    promotionGateSnapshot: {},
    ...overrides,
  };
}

async function seedActiveCandidate(storage: MemStorage, params: {
  strategy?: string;
  symbol?: string;
  expectancy?: number;
  activationStatus?: string;
  validationStatus?: "passed" | "failed" | "quarantined";
  activationIdOffset?: number;
} = {}) {
  const strategy = params.strategy ?? "momentum";
  const symbol = params.symbol ?? "AAPL";
  const entry = tournamentEntry({
    strategy,
    expectancy: params.expectancy ?? 10,
    bySymbol: {
      [symbol]: { tradeCount: 40, winRate: 0.6, totalNetPnL: 400, expectancy: params.expectancy ?? 10, profitFactor: 1.5 },
    },
  });
  const tournament = await storage.saveStrategyTournamentRun(1, {
    name: `${strategy} tournament`,
    status: "completed",
    configJson: JSON.stringify({ sourceRunId: 77 }),
    reportJson: JSON.stringify(tournamentReport(entry)),
    failureReasonsJson: "{}",
    createdAt: "2026-05-01T00:00:00.000Z",
    completedAt: "2026-05-01T00:10:00.000Z",
  });
  const activation = await storage.savePaperStrategyActivation(1, {
    sourceTournamentRunId: tournament.id,
    sourceBacktestRunId: 77,
    strategy,
    status: params.activationStatus ?? "paper_active",
    activatedAt: "2026-05-02T00:00:00.000Z",
    updatedAt: "2026-05-02T00:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    activationRationale: "passed",
    configSnapshotJson: JSON.stringify({ paperOnly: true }),
    promotionGateSnapshotJson: JSON.stringify({ gates: "passed" }),
    latestValidationStatus: params.validationStatus ?? "passed",
    notes: null,
  });
  const trades = [
    paperTrade(1 + (params.activationIdOffset ?? 0), activation.id, 10, strategy),
    paperTrade(2 + (params.activationIdOffset ?? 0), activation.id, -4, strategy),
    paperTrade(3 + (params.activationIdOffset ?? 0), activation.id, 8, strategy),
  ];
  const report = driftReport({
    activationId: activation.id,
    strategy,
    expectancy: params.expectancy ?? 8,
    trades,
  });
  report.status = params.validationStatus ?? "passed";
  await storage.savePaperValidationReport(1, {
    activationId: activation.id,
    sourceTournamentRunId: tournament.id,
    sourceBacktestRunId: 77,
    strategy,
    status: params.validationStatus ?? "passed",
    paperTradeCount: trades.length,
    expectedExpectancy: entry.expectancy,
    paperExpectancy: params.expectancy ?? 8,
    driftPct: 0,
    reportJson: JSON.stringify(report),
    failureReasonsJson: JSON.stringify(report.failureReasons),
    generatedAt: "2026-05-10T00:00:00.000Z",
  });
  return { tournament, activation };
}

describe("paper portfolio allocation research", () => {
  it("allocates equal weights across approved active candidates", () => {
    const report = buildPortfolioAllocationReport({
      mode: "equal_weight",
      caps: { maxWeightPerStrategy: 0.6, maxSymbolExposure: 0.6, maxTotalDrawdownPct: 0.2 },
      candidates: [
        candidate({ activationId: 1, strategy: "momentum" }),
        candidate({
          activationId: 2,
          strategy: "breakout",
          attributedTrades: [paperTrade(1, 2, -3, "breakout"), paperTrade(2, 2, 9, "breakout")],
          bySymbol: {
            MSFT: { tradeCount: 40, winRate: 0.6, totalNetPnL: 360, expectancy: 9, profitFactor: 1.4 },
          },
        }),
      ],
      excludedCandidates: [],
      generatedAt: "2026-05-18T00:00:00.000Z",
    });

    expect(report.decision).toBe("approved");
    expect(report.weights.map((weight) => weight.weight)).toEqual([0.5, 0.5]);
  });

  it("weights candidates by positive expectancy", () => {
    const report = buildPortfolioAllocationReport({
      mode: "expectancy_weighted",
      caps: { maxWeightPerStrategy: 0.9 },
      candidates: [
        candidate({ activationId: 1, strategy: "momentum", expectedExpectancy: 20, paperExpectancy: 20, executionCostAdjustedExpectancy: 19.75 }),
        candidate({ activationId: 2, strategy: "breakout", expectedExpectancy: 5, paperExpectancy: 5, executionCostAdjustedExpectancy: 4.75 }),
      ],
      excludedCandidates: [],
    });

    expect(report.weights[0]!.weight).toBeGreaterThan(report.weights[1]!.weight);
    expect(report.weights[0]!.weight).toBeCloseTo(0.8, 1);
  });

  it("enforces max strategy caps and blocks concentration risk", () => {
    const report = buildPortfolioAllocationReport({
      mode: "expectancy_weighted",
      caps: { maxWeightPerStrategy: 0.6, maxSymbolExposure: 0.3 },
      candidates: [
        candidate({ activationId: 1, strategy: "momentum", expectedExpectancy: 100, paperExpectancy: 100 }),
        candidate({ activationId: 2, strategy: "breakout", expectedExpectancy: 1, paperExpectancy: 1 }),
      ],
      excludedCandidates: [],
    });

    expect(Math.max(...report.weights.map((weight) => weight.weight))).toBeLessThanOrEqual(0.6);
    expect(report.decision).toBe("blocked");
    expect(report.failureReasons.some((reason) => reason.includes("AAPL exposure"))).toBe(true);
  });

  it("blocks high drawdown and correlated allocation", () => {
    const sharedTrades = [paperTrade(1, 1, 10), paperTrade(2, 1, -5), paperTrade(3, 1, 12), paperTrade(4, 1, -4)];
    const report = buildPortfolioAllocationReport({
      mode: "equal_weight",
      caps: {
        maxTotalDrawdownPct: 0.01,
        maxWeightPerStrategy: 0.6,
        correlationThreshold: 0.5,
        maxCorrelatedAllocation: 0.7,
      },
      candidates: [
        candidate({ activationId: 1, strategy: "momentum", expectedMaxDrawdownPct: 0.08, attributedTrades: sharedTrades }),
        candidate({ activationId: 2, strategy: "breakout", expectedMaxDrawdownPct: 0.08, attributedTrades: sharedTrades.map((trade) => ({ ...trade, activationId: 2, strategy: "breakout" })) }),
      ],
      excludedCandidates: [],
    });

    expect(report.decision).toBe("blocked");
    expect(report.failureReasons.some((reason) => reason.includes("combined drawdown"))).toBe(true);
    expect(report.failureReasons.some((reason) => reason.includes("correlated allocation"))).toBe(true);
  });

  it("excludes demoted candidates and persists the allocation report", async () => {
    const storage = new MemStorage();
    await seedActiveCandidate(storage, { strategy: "momentum", symbol: "AAPL", expectancy: 10 });
    await seedActiveCandidate(storage, { strategy: "breakout", symbol: "MSFT", expectancy: 12, validationStatus: "failed", activationIdOffset: 10 });

    const result = await runPaperPortfolioAllocation(storage, 1, {
      mode: "equal_weight",
      generatedAt: "2026-05-18T00:00:00.000Z",
    });
    const history = await storage.getPortfolioOptimizationHistory(1, { limit: 10 });

    expect(result.row.method).toBe("research_portfolio_equal_weight");
    expect(history).toHaveLength(1);
    expect(result.report.candidates).toHaveLength(1);
    expect(result.report.excludedCandidates.some((item) => item.strategy === "breakout")).toBe(true);
  });

  it("includes calibrated execution cost profile metadata", async () => {
    const storage = new MemStorage();
    await seedActiveCandidate(storage);
    await storage.saveExecutionCostProfile(1, {
      source: "paper",
      scopeType: "universe",
      scopeKey: "ALL",
      sampleSize: 80,
      avgSlippageBps: 18,
      p50SlippageBps: 12,
      p90SlippageBps: 30,
      p95SlippageBps: 42,
      estimatedSpreadBps: 9,
      rejectRate: 0.02,
      missedRate: 0.01,
      generatedAt: "2026-05-17T00:00:00.000Z",
      payloadJson: "{}",
    });

    const result = await runPaperPortfolioAllocation(storage, 1, {
      mode: "equal_weight",
    });

    expect(result.report.executionCosts.sampleSize).toBe(80);
    expect(result.report.executionCosts.p95SlippageBps).toBe(42);
    expect(result.report.executionCosts.includedInExpectancy).toBe(true);
  });

  it("does not call broker/order paths", async () => {
    const storage = new MemStorage();
    const orderSpy = vi.fn();
    await seedActiveCandidate(storage);

    await runPaperPortfolioAllocation(Object.assign(storage, { getOrders: orderSpy }) as any, 1);

    expect(orderSpy).not.toHaveBeenCalled();
  });
});
