import { readFileSync } from "fs";
import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import { buildDailyResearchReport, runDailyResearchReport } from "./daily-report";
import type { MacroRegimePerformance, StrategyTournamentEntry, StrategyTournamentReport } from "./tournament";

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

function tournamentEntry(): StrategyTournamentEntry {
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
  };
}

function tournamentReport(): StrategyTournamentReport {
  const entry = tournamentEntry();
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

async function seedPaperCandidate(storage: MemStorage, status = "paper_active") {
  const tournament = await storage.saveStrategyTournamentRun(1, {
    name: "daily tournament",
    status: "completed",
    configJson: JSON.stringify({ sourceRunId: 77 }),
    reportJson: JSON.stringify(tournamentReport()),
    failureReasonsJson: "{}",
    createdAt: "2026-05-01T00:00:00.000Z",
    completedAt: "2026-05-01T00:10:00.000Z",
  });
  const activation = await storage.savePaperStrategyActivation(1, {
    sourceTournamentRunId: tournament.id,
    sourceBacktestRunId: 77,
    strategy: "momentum",
    status,
    activatedAt: "2026-05-02T00:00:00.000Z",
    updatedAt: "2026-05-02T00:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    activationRationale: "passed",
    configSnapshotJson: JSON.stringify({ paperOnly: true }),
    promotionGateSnapshotJson: JSON.stringify({ gates: "passed" }),
    latestValidationStatus: status === "failed_validation" ? "failed" : "passed",
    notes: null,
  });
  for (let index = 0; index < 3; index += 1) {
    await storage.createTrade({
      symbol: "AAPL",
      side: "buy",
      type: "stock",
      strategy: "momentum",
      quantity: 10,
      entryPrice: 100,
      exitPrice: 101,
      pnl: 10,
      status: "closed",
      signal: "fixture",
      confidence: 0.7,
      timestamp: `2026-05-0${index + 3}T14:30:00.000Z`,
      closedAt: `2026-05-0${index + 3}T15:00:00.000Z`,
    }, 1);
  }
  return activation;
}

describe("daily research operations report", () => {
  it("runs steps in the safe daily order", async () => {
    const storage = new MemStorage();
    const report = await buildDailyResearchReport(storage, 1, {
      generatedAt: "2026-05-19T00:00:00.000Z",
    });

    expect(report.steps.map((step) => step.name)).toEqual([
      "recover_sweeps",
      "data_quality",
      "signal_shadow_outcomes",
      "rebuild_order_telemetry",
      "rebuild_execution_costs",
      "paper_validation",
      "portfolio_allocation",
      "live_readiness",
    ]);
    expect(report.steps.find((step) => step.name === "rebuild_order_telemetry")?.status).toBe("skipped");
  });

  it("skips paper-dependent steps when prerequisites are missing", async () => {
    const storage = new MemStorage();
    const report = await buildDailyResearchReport(storage, 1);

    expect(report.health).toBe("idle");
    expect(report.steps.find((step) => step.name === "paper_validation")?.status).toBe("skipped");
    expect(report.steps.find((step) => step.name === "portfolio_allocation")?.status).toBe("skipped");
    expect(report.steps.find((step) => step.name === "live_readiness")?.status).toBe("skipped");
  });

  it("isolates step failures and still persists the daily summary", async () => {
    const storage = new MemStorage();
    const result = await runDailyResearchReport(storage, 1, {
      fetchOrders: async () => {
        throw new Error("broker history unavailable");
      },
    });

    expect(result.report.steps.find((step) => step.name === "rebuild_order_telemetry")?.status).toBe("failed");
    expect(result.report.steps.find((step) => step.name === "rebuild_execution_costs")?.status).toBe("run");
    expect(result.row.method).toBe("research_daily_report");
    expect(result.report.blockers.some((reason) => reason.includes("broker history unavailable"))).toBe(true);
  });

  it("summarizes active, failed, telemetry, cost, portfolio, and readiness state", async () => {
    const storage = new MemStorage();
    await seedPaperCandidate(storage);
    const report = await buildDailyResearchReport(storage, 1, {
      fetchOrders: async () => [
        {
          id: "ord-1",
          symbol: "AAPL",
          side: "buy",
          qty: 10,
          filled_qty: 10,
          limit_price: 100,
          filled_avg_price: 100.1,
          status: "filled",
          type: "limit",
          time_in_force: "day",
          created_at: "2026-05-10T14:30:00.000Z",
          submitted_at: "2026-05-10T14:30:00.000Z",
          filled_at: "2026-05-10T14:30:05.000Z",
        },
      ],
    });

    expect(report.activePaperCandidates).toHaveLength(1);
    expect(report.telemetry.sampleSize).toBeGreaterThan(0);
    expect(report.executionCost.sampleSize).toBeGreaterThan(0);
    expect(report.portfolioAllocation.rowId).toBeTruthy();
    expect(report.liveReadiness.rowId).toBeTruthy();
    expect(report.dataQuality.rowId).toBeTruthy();
  });

  it("includes signal shadow learning summary in the daily digest", async () => {
    const storage = new MemStorage();
    await storage.createSignal({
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
      outcomePrimaryReturnPct: 0.02,
      mfePct: 0.03,
      maePct: -0.004,
      outcomeResolvedAt: "2026-05-19T15:00:00.000Z",
      timestamp: "2026-05-19T14:00:00.000Z",
    }, 1);

    const report = await buildDailyResearchReport(storage, 1, {
      generatedAt: "2026-05-19T16:00:00.000Z",
      signalOutcomeBackfillLimit: 0,
    });

    expect(report.steps.find((step) => step.name === "signal_shadow_outcomes")?.status).toBe("run");
    expect(report.signalShadow.totalResolved).toBe(1);
    expect(report.signalShadow.correctRate).toBe(1);
    expect(report.signalShadow.topMissedOpportunities[0]?.symbol).toBe("AAPL");
    expect(report.gateRecommendations.createSweep).toBe(0);
    expect(report.gateRecommendations.topRecommendations[0]?.action).toBe("collect_more_data");
    expect(report.signalShadowFreshness.recommendation).toBe("fresh");
    expect(report.signalShadowFreshness.latestResolvedAt).toBe("2026-05-19T15:00:00.000Z");
  });

  it("records blocked or failed candidates in the digest", async () => {
    const storage = new MemStorage();
    await seedPaperCandidate(storage, "failed_validation");

    const report = await buildDailyResearchReport(storage, 1);

    expect(report.failedOrQuarantinedCandidates).toHaveLength(1);
    expect(report.candidatesBlockedOrFailed[0]?.reason).toContain("failed_validation");
  });

  it("keeps readiness wording research-only", () => {
    const source = readFileSync("client/src/pages/backtest.tsx", "utf8");

    expect(source).not.toContain("READY FOR MICRO-LIVE");
    expect(source).toContain("READY FOR HUMAN REVIEW");
    expect(source).not.toContain("Go Live");
  });

  it("does not call live order placement paths", async () => {
    const storage = new MemStorage();
    const placeOrder = vi.fn();
    await seedPaperCandidate(storage);

    await buildDailyResearchReport(Object.assign(storage, { placeOrder }) as any, 1);

    expect(placeOrder).not.toHaveBeenCalled();
  });
});
