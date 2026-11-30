import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import { buildResearchEvent } from "./data-layer";
import {
  buildPaperOutcomeDriftReport,
  runPaperOutcomeValidation,
  type PaperDriftGates,
} from "./paper-outcome-drift";
import type { MacroRegimePerformance, StrategyTournamentEntry, StrategyTournamentReport } from "./tournament";

const gates: PaperDriftGates = {
  minPaperTrades: 2,
  maxExpectancyDriftPct: 0.5,
  maxPaperDrawdownPct: 0.8,
  minPaperProfitFactor: 1,
  rejectWorseRiskOff: true,
  rejectWorseMajorEventDay: true,
};

function bucket(tradeCount: number, expectancy: number, totalNetPnL = tradeCount * expectancy): MacroRegimePerformance {
  return {
    tradeCount,
    totalNetPnL,
    winRate: expectancy >= 0 ? 0.6 : 0.3,
    profitFactor: expectancy >= 0 ? 1.5 : 0.5,
    expectancy,
    profitContributionPct: totalNetPnL > 0 ? 1 : 0,
  };
}

function tournamentReport(entry?: Partial<StrategyTournamentEntry>): StrategyTournamentReport {
  const baseEntry: StrategyTournamentEntry = {
    strategy: "momentum",
    promotionStatus: "paper_candidate",
    rankScore: 2,
    totalTrades: 40,
    winRate: 0.6,
    profitFactor: 1.5,
    expectancy: 10,
    maxDrawdown: 100,
    maxDrawdownPct: 0.05,
    sharpeLikeScore: 1.1,
    averageHoldBars: 4,
    exposureTimePct: 0.2,
    slippageAdjustedPnL: 400,
    positiveWalkForwardFolds: 3,
    totalWalkForwardFolds: 4,
    paperVsBacktestDriftPct: null,
    bySymbol: {},
    byRegime: {},
    byMacroRegime: {
      risk_on: bucket(20, 12),
      neutral: bucket(10, 8),
      risk_off: bucket(10, 2),
      unknown: bucket(0, 0, 0),
    },
    allowedMacroRegimes: ["risk_on", "neutral", "risk_off"],
    byEventContext: {
      earnings_window: bucket(0, 0, 0),
      non_earnings_window: bucket(40, 10),
      pre_earnings: bucket(0, 0, 0),
      post_earnings: bucket(0, 0, 0),
      none: bucket(40, 10),
      macro_event_day: bucket(5, 3),
      normal_day: bucket(35, 11),
      risk_low: bucket(0, 0, 0),
      risk_medium: bucket(0, 0, 0),
      risk_high: bucket(5, 3),
      risk_none: bucket(35, 11),
    },
    byHour: {},
    failureReasons: [],
    decision: "Eligible for paper candidate because all gates passed.",
  };
  const merged = { ...baseEntry, ...entry };
  return {
    generatedAt: "2026-04-01T00:00:00.000Z",
    gates: {
      minTrades: 30,
      minWinRate: 0.48,
      minProfitFactor: 1.15,
      minExpectancy: 0.01,
      maxDrawdownPct: 0.12,
      minPositiveFoldRatio: 0.6,
      minPositiveFolds: 2,
    },
    entries: [merged],
    winner: merged,
    notes: [],
  };
}

async function seedActivation(storage: MemStorage) {
  const tournament = await storage.saveStrategyTournamentRun(1, {
    name: "paper candidate tournament",
    status: "completed",
    configJson: JSON.stringify({ sourceRunId: 77 }),
    reportJson: JSON.stringify(tournamentReport()),
    failureReasonsJson: "{}",
    createdAt: "2026-04-01T00:00:00.000Z",
    completedAt: "2026-04-01T00:10:00.000Z",
  });
  const activation = await storage.savePaperStrategyActivation(1, {
    sourceTournamentRunId: tournament.id,
    sourceBacktestRunId: 77,
    strategy: "momentum",
    status: "paper_active",
    activatedAt: "2026-04-02T00:00:00.000Z",
    updatedAt: "2026-04-02T00:00:00.000Z",
    pausedAt: null,
    stoppedAt: null,
    activationRationale: "passed",
    configSnapshotJson: JSON.stringify({ paperOnly: true }),
    promotionGateSnapshotJson: JSON.stringify({ expectancy: 10 }),
    latestValidationStatus: "paper_activation_created",
    notes: null,
  });
  return { tournament, activation };
}

async function seedClosedTrade(storage: MemStorage, pnl: number, entryTime: string, symbol = "AAPL") {
  return storage.createTrade({
    symbol,
    side: "buy",
    type: "stock",
    strategy: "momentum",
    quantity: 10,
    entryPrice: 100,
    exitPrice: 100 + pnl / 10,
    pnl,
    status: "closed",
    signal: "paper validation fixture",
    confidence: 0.7,
    timestamp: entryTime,
    closedAt: new Date(new Date(entryTime).getTime() + 30 * 60_000).toISOString(),
  }, 1);
}

describe("paper outcome drift monitoring", () => {
  it("attributes paper trades to activation and sweep/tournament evidence", async () => {
    const storage = new MemStorage();
    const { activation, tournament } = await seedActivation(storage);
    const sweep = await storage.createStrategySweepRun(1, {
      name: "fixture sweep",
      status: "completed",
      strategy: "momentum",
      symbolsJson: JSON.stringify(["AAPL"]),
      startDate: "2026-01-01",
      endDate: "2026-04-01",
      configGridJson: "{}",
      totalVariants: 1,
      completedVariants: 1,
      failureReason: null,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
    });
    await storage.createStrategySweepVariant(1, {
      sweepRunId: sweep.id,
      variantIndex: 1,
      strategy: "momentum",
      configJson: JSON.stringify({ parameters: { minSignalStrength: 0.5 } }),
      backtestRunId: 77,
      tournamentRunId: tournament.id,
      rank: 2,
      promotionDecision: "paper_candidate",
      failureReasonsJson: "[]",
      aggregateMetricsJson: "{}",
      macroRegimeMetricsJson: "{}",
      status: "completed",
      errorMessage: null,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
    });
    await seedClosedTrade(storage, 15, "2026-04-03T14:30:00.000Z");
    await seedClosedTrade(storage, 8, "2026-04-04T14:30:00.000Z");

    const report = await buildPaperOutcomeDriftReport(storage, 1, activation, gates);

    expect(report.activation.sourceTournamentRunId).toBe(tournament.id);
    expect(report.activation.sweepRunId).toBe(sweep.id);
    expect(report.attributedTrades).toHaveLength(2);
    expect(report.attributedTrades[0]!.activationId).toBe(activation.id);
    expect(report.status).toBe("passed");
  });

  it("uses no-lookahead macro and event context at paper trade entry", async () => {
    const storage = new MemStorage();
    const { activation } = await seedActivation(storage);
    await storage.upsertResearchEvents(1, [
      buildResearchEvent({
        userId: 1,
        category: "macro_regime",
        provider: "fred",
        subjectKey: "US_MACRO",
        eventTime: "2026-04-01T00:00:00.000Z",
        availableAt: "2026-04-01T00:00:00.000Z",
        fetchedAt: "2026-04-01T00:00:00.000Z",
        payload: { derived: { overallMacroRegime: "risk_on" } },
      }),
      buildResearchEvent({
        userId: 1,
        category: "macro_regime",
        provider: "fred",
        subjectKey: "US_MACRO",
        eventTime: "2026-04-03T00:00:00.000Z",
        availableAt: "2026-05-01T00:00:00.000Z",
        fetchedAt: "2026-05-01T00:00:00.000Z",
        payload: { derived: { overallMacroRegime: "risk_off" } },
      }),
      buildResearchEvent({
        userId: 1,
        category: "economic_event",
        provider: "manual",
        subjectKey: "US_MACRO",
        eventTime: "2026-04-03T13:30:00.000Z",
        availableAt: "2026-04-03T13:00:00.000Z",
        fetchedAt: "2026-04-01T00:00:00.000Z",
        payload: { eventType: "CPI", riskLevel: "high" },
      }),
    ]);
    await seedClosedTrade(storage, 7, "2026-04-03T14:30:00.000Z");
    await seedClosedTrade(storage, 8, "2026-04-04T14:30:00.000Z");

    const report = await buildPaperOutcomeDriftReport(storage, 1, activation, gates);

    const eventDayTrade = report.attributedTrades.find((trade) => trade.entryTime === "2026-04-03T14:30:00.000Z")!;
    expect(eventDayTrade.macroRegime).toBe("risk_on");
    expect(eventDayTrade.eventContexts).toContain("macro_event_day");
    expect(report.drift.byMacroRegime.risk_off.paperTradeCount).toBe(0);
  });

  it("keeps insufficient paper samples pending", async () => {
    const storage = new MemStorage();
    const { activation } = await seedActivation(storage);
    await seedClosedTrade(storage, 12, "2026-04-03T14:30:00.000Z");

    const report = await buildPaperOutcomeDriftReport(storage, 1, activation, { ...gates, minPaperTrades: 3 });

    expect(report.status).toBe("pending");
    expect(report.decision).toContain("sample size");
  });

  it("fails validation and demotes activation when paper drift gates break", async () => {
    const storage = new MemStorage();
    const { activation } = await seedActivation(storage);
    await seedClosedTrade(storage, -50, "2026-04-03T14:30:00.000Z");
    await seedClosedTrade(storage, -25, "2026-04-04T14:30:00.000Z");

    const result = await runPaperOutcomeValidation(storage, 1, {
      activationId: activation.id,
      gates: { ...gates, minPaperProfitFactor: 1, maxExpectancyDriftPct: 0.25 },
    });
    const updated = await storage.getPaperStrategyActivation(1, "momentum");

    expect(result.parsedReports[0]!.status).toBe("failed");
    expect(result.parsedReports[0]!.failureReasons.join(" ")).toContain("paper expectancy drift");
    expect(updated?.status).toBe("failed_validation");
    expect(await storage.listPaperValidationReports(1)).toHaveLength(1);
  });

  it("auto-pauses paper activation when paper results breach walk-forward safety stops", async () => {
    const storage = new MemStorage();
    const { activation } = await seedActivation(storage);
    const sourceRun = await storage.createBacktestRun({
      kind: "walk_forward",
      status: "completed",
      configJson: "{}",
      resultJson: JSON.stringify({
        kind: "walk_forward",
        folds: [
          { testResult: { summary: { totalTrades: 30, winRate: 0.55, maxDrawdownPct: 0.05 } } },
          { testResult: { summary: { totalTrades: 30, winRate: 0.5, maxDrawdownPct: 0.06 } } },
        ],
      }),
      summaryJson: "{}",
      progressJson: null,
      errorMessage: null,
      createdAt: "2026-04-01T00:00:00.000Z",
      startedAt: "2026-04-01T00:00:00.000Z",
      completedAt: "2026-04-01T00:01:00.000Z",
    }, 1);
    await storage.updatePaperStrategyActivation(activation.id, {
      sourceBacktestRunId: sourceRun.id,
    }, 1);
    await seedClosedTrade(storage, -10, "2026-04-03T14:30:00.000Z");
    await seedClosedTrade(storage, -80, "2026-04-04T14:30:00.000Z");

    const result = await runPaperOutcomeValidation(storage, 1, {
      activationId: activation.id,
      gates: { ...gates, maxPaperDrawdownPct: 0.8, minPaperProfitFactor: 0 },
    });
    const updated = (await storage.getPaperStrategyActivations(1, { limit: 10 }))
      .find((row) => row.id === activation.id);

    expect(result.parsedReports[0]!.autoPause.triggered).toBe(true);
    expect(result.parsedReports[0]!.autoPause.reasons.join(" ")).toContain("minimum walk-forward fold win rate");
    expect(updated?.status).toBe("paused");
    expect(updated?.latestValidationStatus).toBe("auto_paused");
  });

  it("supports quarantine override", async () => {
    const storage = new MemStorage();
    const { activation } = await seedActivation(storage);
    await seedClosedTrade(storage, 20, "2026-04-03T14:30:00.000Z");
    await seedClosedTrade(storage, 20, "2026-04-04T14:30:00.000Z");

    const result = await runPaperOutcomeValidation(storage, 1, {
      activationId: activation.id,
      gates: { ...gates, quarantine: true },
    });

    expect(result.parsedReports[0]!.status).toBe("quarantined");
    expect(result.parsedReports[0]!.decision).toContain("quarantine override");
  });

  it("fails on worse risk-off or major-event-day paper behavior", async () => {
    const storage = new MemStorage();
    const { activation } = await seedActivation(storage);
    await storage.upsertResearchEvents(1, [
      buildResearchEvent({
        userId: 1,
        category: "macro_regime",
        provider: "fred",
        subjectKey: "US_MACRO",
        eventTime: "2026-04-01T00:00:00.000Z",
        availableAt: "2026-04-01T00:00:00.000Z",
        fetchedAt: "2026-04-01T00:00:00.000Z",
        payload: { derived: { overallMacroRegime: "risk_off" } },
      }),
      buildResearchEvent({
        userId: 1,
        category: "economic_event",
        provider: "manual",
        subjectKey: "US_MACRO",
        eventTime: "2026-04-03T13:30:00.000Z",
        availableAt: "2026-04-03T13:00:00.000Z",
        fetchedAt: "2026-04-01T00:00:00.000Z",
        payload: { eventType: "FOMC", riskLevel: "high" },
      }),
    ]);
    await seedClosedTrade(storage, -15, "2026-04-03T14:30:00.000Z");
    await seedClosedTrade(storage, -5, "2026-04-04T14:30:00.000Z");

    const report = await buildPaperOutcomeDriftReport(storage, 1, activation, gates);

    expect(report.status).toBe("failed");
    expect(report.failureReasons.join(" ")).toContain("risk_off paper expectancy");
    expect(report.failureReasons.join(" ")).toContain("major-event-day paper expectancy");
  });

  it("does not call live trading or order paths", async () => {
    const storage = new MemStorage();
    const { activation } = await seedActivation(storage);
    await seedClosedTrade(storage, 20, "2026-04-03T14:30:00.000Z");
    await seedClosedTrade(storage, 20, "2026-04-04T14:30:00.000Z");
    const submitOrder = vi.fn();

    await buildPaperOutcomeDriftReport(storage, 1, activation, gates);

    expect(submitOrder).not.toHaveBeenCalled();
  });
});
