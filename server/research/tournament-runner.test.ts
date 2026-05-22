import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import type { BacktestResult, BacktestTrade, WalkForwardReport } from "../backtest/types";
import { buildEventContextLookupForTrades, readPromotionGatesFromEnv, runTournamentFromBacktestRun } from "./tournament-runner";
import { buildResearchEvent } from "./data-layer";

function makeTrade(index: number, netPnL: number): BacktestTrade {
  return {
    symbol: index % 2 === 0 ? "AAPL" : "MSFT",
    assetType: "stock",
    strategy: "momentum",
    entryDate: `2026-03-${String((index % 20) + 1).padStart(2, "0")}T14:30:00.000Z`,
    exitDate: `2026-03-${String((index % 20) + 1).padStart(2, "0")}T15:00:00.000Z`,
    entryPrice: 100,
    exitPrice: 101,
    side: "long",
    quantity: 10,
    grossPnL: netPnL,
    slippage: 0.5,
    commission: 0,
    netPnL,
    holdBars: 6,
    regime: index % 2 === 0 ? "trending:bullish:normal" : "ranging:sideways:low",
    mlFeatures: {},
    mlProbability: 0.72,
    outcome: netPnL > 0 ? "win" : "loss",
    exitReason: netPnL > 0 ? "take_profit" : "stop_loss",
  };
}

function aggregateBacktest(): BacktestResult {
  const trades = Array.from({ length: 36 }, (_, index) => makeTrade(index, index % 6 === 0 ? -20 : 30));
  return {
    kind: "backtest",
    generatedAt: "2026-04-01T00:00:00.000Z",
    config: {
      symbols: ["AAPL", "MSFT"],
      startDate: "2026-03-01",
      endDate: "2026-04-01",
      strategies: ["momentum"],
      slippagePct: 0.001,
      commissionPerTrade: 0,
      initialCapital: 25_000,
      maxOpenTrades: 4,
      stopLossPct: 0.02,
      takeProfitPct: 0.04,
    },
    trades,
    summary: {
      totalTrades: trades.length,
      winRate: 0.8333,
      totalNetPnL: 780,
      expectancy: 21.6667,
      profitFactor: 7.5,
      maxDrawdown: 20,
      maxDrawdownPct: 0.001,
      sharpeRatio: 1.4,
      byStrategy: {
        momentum: { tradeCount: trades.length, winRate: 0.8333, totalNetPnL: 780, expectancy: 21.6667, profitFactor: 7.5 },
      },
      byRegime: {
        "trending:bullish:normal": { tradeCount: 18, winRate: 0.8333, totalNetPnL: 390, expectancy: 21.6667, profitFactor: 7.5 },
        "ranging:sideways:low": { tradeCount: 18, winRate: 0.8333, totalNetPnL: 390, expectancy: 21.6667, profitFactor: 7.5 },
      },
      byMonth: {},
      bySymbol: {
        AAPL: { tradeCount: 18, winRate: 0.8333, totalNetPnL: 390, expectancy: 21.6667, profitFactor: 7.5 },
        MSFT: { tradeCount: 18, winRate: 0.8333, totalNetPnL: 390, expectancy: 21.6667, profitFactor: 7.5 },
      },
      byExitReason: {},
      byHour: {
        "14": { hour: 14, tradeCount: 36, totalNetPnL: 780, winRate: 0.8333, expectancy: 21.6667 },
      },
    },
    equityCurve: [],
    notes: [],
  };
}

function weakWalkForward(): WalkForwardReport {
  const aggregate = aggregateBacktest();
  return {
    kind: "walk_forward",
    generatedAt: "2026-04-01T00:00:00.000Z",
    config: aggregate.config,
    walkForwardConfig: {
      totalStartDate: "2026-03-01",
      totalEndDate: "2026-04-01",
      trainWindowDays: 10,
      testWindowDays: 5,
      stepDays: 5,
    },
    folds: [40, -30, -25].map((pnl, index) => ({
      foldNumber: index + 1,
      trainStart: "2026-03-01",
      trainEnd: "2026-03-10",
      testStart: "2026-03-11",
      testEnd: "2026-03-15",
      trainTrades: [],
      testTrades: [makeTrade(index, pnl)],
      testResult: aggregate,
      modelTrainedOn: 36,
      foldModel: {
        status: "trained",
        sampleSize: 36,
        trainSampleCount: 28,
        holdoutSampleCount: 8,
        holdoutAuc: 0.61,
        holdoutBrier: 0.2,
        deploymentReady: true,
      },
    })),
    aggregateTestResult: aggregate,
    consistency: {
      positiveFolds: 1,
      totalFolds: 3,
      avgTestExpectancy: -5,
      worstFoldPnL: -30,
      bestFoldPnL: 40,
      stdDevExpectancy: 4,
    },
    notes: [],
  };
}

describe("tournament runner", () => {
  it("uses documented promotion gate defaults when env vars are blank or missing", () => {
    const previous = {
      minTrades: process.env.STRATEGY_GATE_MIN_TRADES,
      maxDrawdown: process.env.STRATEGY_GATE_MAX_DRAWDOWN_PCT,
    };
    try {
      delete process.env.STRATEGY_GATE_MIN_TRADES;
      process.env.STRATEGY_GATE_MAX_DRAWDOWN_PCT = "";

      const gates = readPromotionGatesFromEnv();

      expect(gates.minTrades).toBe(30);
      expect(gates.maxDrawdownPct).toBe(0.12);
    } finally {
      if (previous.minTrades == null) {
        delete process.env.STRATEGY_GATE_MIN_TRADES;
      } else {
        process.env.STRATEGY_GATE_MIN_TRADES = previous.minTrades;
      }
      if (previous.maxDrawdown == null) {
        delete process.env.STRATEGY_GATE_MAX_DRAWDOWN_PCT;
      } else {
        process.env.STRATEGY_GATE_MAX_DRAWDOWN_PCT = previous.maxDrawdown;
      }
    }
  });

  it("adapts a completed walk-forward run, saves the report, and rejects weak folds", async () => {
    const storage = new MemStorage();
    const run = await storage.createBacktestRun(
      {
        kind: "walk_forward",
        status: "completed",
        configJson: JSON.stringify({ fixture: true }),
        resultJson: JSON.stringify(weakWalkForward()),
        summaryJson: null,
        progressJson: null,
        createdAt: "2026-04-01T00:00:00.000Z",
        completedAt: "2026-04-01T00:10:00.000Z",
      },
      1,
    );

    const result = await runTournamentFromBacktestRun(storage, 1, {
      runId: run.id,
      gates: {
        minTrades: 30,
        minPositiveFolds: 2,
        minPositiveFoldRatio: 0.6,
      },
    });

    expect(result.sourceRun.kind).toBe("walk_forward");
    expect(result.report.entries).toHaveLength(1);
    expect(result.report.entries[0]!.promotionStatus).toBe("rejected");
    expect(result.report.entries[0]!.decision).toContain("Do not promote because");
    expect(result.report.entries[0]!.failureReasons.join(" ")).toContain("positive folds");

    const savedRuns = await storage.listStrategyTournamentRuns(1);
    expect(savedRuns).toHaveLength(1);
    expect(savedRuns[0]!.status).toBe("completed_no_candidates");
    expect(JSON.parse(savedRuns[0]!.failureReasonsJson ?? "{}").momentum.join(" ")).toContain("positive folds");
  });

  it("refuses incomplete runs", async () => {
    const storage = new MemStorage();
    const run = await storage.createBacktestRun(
      {
        kind: "backtest",
        status: "running",
        configJson: "{}",
        resultJson: JSON.stringify(aggregateBacktest()),
        createdAt: "2026-04-01T00:00:00.000Z",
      },
      1,
    );

    await expect(runTournamentFromBacktestRun(storage, 1, { runId: run.id })).rejects.toThrow(/only completed/);
  });

  it("attaches only macro snapshots available as of trade entry timestamps", async () => {
    const storage = new MemStorage();
    await storage.upsertResearchEvents(1, [
      buildResearchEvent({
        userId: 1,
        category: "macro_regime",
        provider: "fred",
        subjectKey: "US_MACRO",
        eventTime: "2026-03-01T00:00:00.000Z",
        availableAt: "2026-03-01T00:00:00.000Z",
        fetchedAt: "2026-03-01T00:00:00.000Z",
        payload: {
          asOfDate: "2026-03-01",
          source: "fred",
          observations: {},
          derived: { overallMacroRegime: "risk_on" },
        },
      }),
      buildResearchEvent({
        userId: 1,
        category: "macro_regime",
        provider: "fred",
        subjectKey: "US_MACRO",
        eventTime: "2026-03-10T00:00:00.000Z",
        availableAt: "2026-04-01T00:00:00.000Z",
        fetchedAt: "2026-04-01T00:00:00.000Z",
        payload: {
          asOfDate: "2026-03-10",
          source: "fred",
          observations: {},
          derived: { overallMacroRegime: "risk_off" },
        },
      }),
    ]);
    const run = await storage.createBacktestRun(
      {
        kind: "backtest",
        status: "completed",
        configJson: JSON.stringify({ fixture: true }),
        resultJson: JSON.stringify(aggregateBacktest()),
        createdAt: "2026-04-01T00:00:00.000Z",
        completedAt: "2026-04-01T00:10:00.000Z",
      },
      1,
    );

    const result = await runTournamentFromBacktestRun(storage, 1, {
      runId: run.id,
      gates: {
        minTrades: 30,
        minPositiveFolds: 0,
        minPositiveFoldRatio: 0,
      },
    });

    const momentum = result.report.entries[0]!;
    expect(momentum.byMacroRegime.risk_on.tradeCount).toBe(36);
    expect(momentum.byMacroRegime.risk_off.tradeCount).toBe(0);
  });

  it("attaches event context without using unavailable earnings rows", async () => {
    const storage = new MemStorage();
    const trades = [
      { ...makeTrade(0, 25), symbol: "AAPL", entryDate: "2026-03-04T14:30:00.000Z" },
      { ...makeTrade(1, 25), symbol: "MSFT", entryDate: "2026-03-04T14:30:00.000Z" },
    ];
    await storage.upsertResearchEvents(1, [
      buildResearchEvent({
        userId: 1,
        category: "earnings",
        provider: "finnhub",
        subjectKey: "AAPL",
        eventTime: "2026-03-05T12:00:00.000Z",
        availableAt: "2026-03-01T00:00:00.000Z",
        fetchedAt: "2026-03-01T00:00:00.000Z",
        payload: { eventType: "earnings", riskLevel: "high" },
      }),
      buildResearchEvent({
        userId: 1,
        category: "earnings",
        provider: "finnhub",
        subjectKey: "MSFT",
        eventTime: "2026-03-05T12:00:00.000Z",
        availableAt: "2026-03-06T00:00:00.000Z",
        fetchedAt: "2026-03-06T00:00:00.000Z",
        payload: { eventType: "earnings", riskLevel: "high" },
      }),
    ]);

    const lookup = await buildEventContextLookupForTrades(storage, 1, trades);
    expect(lookup[`${trades[0]!.strategy}|${trades[0]!.symbol}|${trades[0]!.entryDate}|${trades[0]!.exitDate}|25`]).toEqual(
      expect.arrayContaining(["earnings_window", "pre_earnings", "risk_high"]),
    );
    expect(lookup[`${trades[1]!.strategy}|${trades[1]!.symbol}|${trades[1]!.entryDate}|${trades[1]!.exitDate}|25`]).toEqual(
      expect.arrayContaining(["non_earnings_window", "risk_none"]),
    );
  });
});
