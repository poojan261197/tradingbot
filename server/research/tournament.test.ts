import { describe, expect, it } from "vitest";
import type { BacktestResult, BacktestTrade, WalkForwardReport } from "../backtest/types";
import { buildStrategyTournamentReport, evaluatePromotion, tradeMacroLookupKey } from "./tournament";

function trade(strategy: "momentum" | "mean_reversion", netPnL: number, index: number): BacktestTrade {
  return {
    symbol: index % 2 === 0 ? "AAPL" : "MSFT",
    assetType: "stock",
    strategy,
    entryDate: `2026-01-${String(index + 1).padStart(2, "0")}T14:30:00.000Z`,
    exitDate: `2026-01-${String(index + 1).padStart(2, "0")}T15:00:00.000Z`,
    entryPrice: 100,
    exitPrice: 101,
    side: "long",
    quantity: 10,
    grossPnL: netPnL,
    slippage: 1,
    commission: 0,
    netPnL,
    holdBars: 6,
    regime: index % 2 === 0 ? "trending:bullish:normal" : "ranging:sideways:low",
    mlFeatures: {},
    mlProbability: 0.7,
    outcome: netPnL >= 0 ? "win" : "loss",
    exitReason: "take_profit",
  };
}

function navCurve(dailyChange: number) {
  return Array.from({ length: 32 }, (_, index) => ({
    timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
    equity: 25_000 + index * dailyChange + (index % 2 === 0 ? -5 : 5),
  }));
}

function result(): BacktestResult {
  const momentumTrades = Array.from({ length: 40 }, (_, index) => trade("momentum", index % 4 === 0 ? -20 : 30, index));
  const mrTrades = Array.from({ length: 8 }, (_, index) => trade("mean_reversion", index % 2 === 0 ? -25 : 10, index + 50));
  return {
    kind: "backtest",
    generatedAt: "2026-02-01T00:00:00.000Z",
    config: {
      symbols: ["AAPL", "MSFT"],
      startDate: "2026-01-01",
      endDate: "2026-02-01",
      strategies: ["momentum", "mean_reversion"],
      slippagePct: 0.001,
      commissionPerTrade: 0,
      initialCapital: 25_000,
      maxOpenTrades: 4,
      stopLossPct: 0.02,
      takeProfitPct: 0.04,
    },
    trades: [...momentumTrades, ...mrTrades],
    summary: {
      totalTrades: 48,
      winRate: 0.67,
      totalNetPnL: 700,
      expectancy: 14.58,
      profitFactor: 3,
      maxDrawdown: 40,
      maxDrawdownPct: 0.01,
      sharpeRatio: 1.2,
      byStrategy: {
        momentum: { tradeCount: 40, winRate: 0.75, totalNetPnL: 700, expectancy: 17.5, profitFactor: 4.5 },
        mean_reversion: { tradeCount: 8, winRate: 0.5, totalNetPnL: -60, expectancy: -7.5, profitFactor: 0.4 },
      },
      byRegime: {
        "trending:bullish:normal": { tradeCount: 20, winRate: 0.75, totalNetPnL: 350, expectancy: 17.5, profitFactor: 4.5 },
        "ranging:sideways:low": { tradeCount: 20, winRate: 0.75, totalNetPnL: 350, expectancy: 17.5, profitFactor: 4.5 },
      },
      byMonth: {},
      bySymbol: {
        AAPL: { tradeCount: 20, winRate: 0.75, totalNetPnL: 350, expectancy: 17.5, profitFactor: 4.5 },
        MSFT: { tradeCount: 20, winRate: 0.75, totalNetPnL: 350, expectancy: 17.5, profitFactor: 4.5 },
      },
      byExitReason: {},
      byHour: {
        "14": { hour: 14, tradeCount: 48, totalNetPnL: 640, winRate: 0.67, expectancy: 13.33 },
      },
    },
    equityCurve: [],
    strategyEquityCurves: {
      momentum: navCurve(20),
      mean_reversion: navCurve(-10),
    },
    notes: [],
  };
}

function walkForward(backtest: BacktestResult): WalkForwardReport {
  return {
    kind: "walk_forward",
    generatedAt: backtest.generatedAt,
    config: backtest.config,
    walkForwardConfig: {
      totalStartDate: "2026-01-01",
      totalEndDate: "2026-02-01",
      trainWindowDays: 10,
      testWindowDays: 5,
      stepDays: 5,
    },
    folds: [1, 2, 3].map((foldNumber) => ({
      foldNumber,
      trainStart: "2026-01-01",
      trainEnd: "2026-01-10",
      testStart: "2026-01-11",
      testEnd: "2026-01-15",
      trainTrades: [],
      testTrades: [trade("momentum", foldNumber === 2 ? -5 : 40, foldNumber)],
      testResult: backtest,
      modelTrainedOn: 30,
      foldModel: {
        status: "trained",
        sampleSize: 30,
        trainSampleCount: 24,
        holdoutSampleCount: 6,
        holdoutAuc: 0.6,
        holdoutBrier: 0.2,
        deploymentReady: true,
      },
    })),
    aggregateTestResult: backtest,
    consistency: {
      positiveFolds: 2,
      totalFolds: 3,
      avgTestExpectancy: 10,
      worstFoldPnL: -5,
      bestFoldPnL: 40,
      stdDevExpectancy: 1,
    },
    notes: [],
  };
}

describe("strategy tournament", () => {
  it("passes a strategy to paper_candidate only when promotion gates pass", () => {
    const report = buildStrategyTournamentReport({
      backtestResult: result(),
      walkForwardReport: walkForward(result()),
      gates: { minTrades: 30, minPositiveFolds: 2, minPositiveFoldRatio: 0.6 },
    });

    const momentum = report.entries.find((entry) => entry.strategy === "momentum")!;
    const meanReversion = report.entries.find((entry) => entry.strategy === "mean_reversion")!;
    expect(momentum.promotionStatus).toBe("paper_candidate");
    expect(momentum.decision).toContain("Eligible for paper candidate");
    expect(momentum.byRegime["trending:bullish:normal"]).toBeDefined();
    expect(meanReversion.promotionStatus).toBe("rejected");
    expect(meanReversion.decision).toContain("Do not promote because");
    expect(meanReversion.failureReasons.join(" ")).toContain("sample size");
  });

  it("fails closed when comparable per-strategy daily NAV is absent", () => {
    const backtest = result();
    delete backtest.strategyEquityCurves;
    const report = buildStrategyTournamentReport({
      backtestResult: backtest,
      walkForwardReport: walkForward(backtest),
      gates: { minTrades: 30, minPositiveFolds: 2, minPositiveFoldRatio: 0.6 },
    });
    const momentum = report.entries.find((entry) => entry.strategy === "momentum")!;
    expect(momentum.promotionStatus).toBe("rejected");
    expect(momentum.riskAdjustedMetricStatus).toBe("unavailable");
    expect(momentum.sharpeLikeScore).toBe(0);
    expect(momentum.failureReasons.join(" ")).toContain("marked-to-market NAV is missing");
  });

  it("enforces quarantine and paper-vs-backtest drift failures", () => {
    expect(
      evaluatePromotion({
        summary: { tradeCount: 100, winRate: 0.6, totalNetPnL: 1000, expectancy: 10, profitFactor: 2 },
        maxDrawdownPct: 0.03,
        positiveFolds: 4,
        totalFolds: 5,
        quarantined: true,
      }).status,
    ).toBe("quarantined");

    expect(
      evaluatePromotion({
        summary: { tradeCount: 100, winRate: 0.6, totalNetPnL: 1000, expectancy: 10, profitFactor: 2 },
        maxDrawdownPct: 0.03,
        positiveFolds: 4,
        totalFolds: 5,
        paperVsBacktestDriftPct: 0.7,
      }).decision,
    ).toContain("paper-vs-backtest drift");
  });

  it("rejects promotion when no walk-forward folds were supplied", () => {
    const decision = evaluatePromotion({
      summary: { tradeCount: 100, winRate: 0.6, totalNetPnL: 1_000, expectancy: 10, profitFactor: 2 },
      maxDrawdownPct: 0.03,
      positiveFolds: 0,
      totalFolds: 0,
    });
    expect(decision.status).toBe("rejected");
    expect(decision.failureReasons.join(" ")).toContain("walk-forward evidence is missing");
  });

  it("reports and gates strategy performance by macro regime", () => {
    const backtest = result();
    const macroRegimeByTradeKey = Object.fromEntries(
      backtest.trades.map((item, index) => [
        tradeMacroLookupKey(item),
        index < 20 ? "risk_on" : index < 40 ? "risk_off" : "neutral",
      ]),
    );
    const report = buildStrategyTournamentReport({
      backtestResult: backtest,
      walkForwardReport: walkForward(backtest),
      macroRegimeByTradeKey,
      gates: {
        minTrades: 30,
        minPositiveFolds: 2,
        minPositiveFoldRatio: 0.6,
        rejectNegativeRiskOff: true,
        minMacroRegimeExpectancy: 0,
        minMacroRegimeProfitFactor: 1,
        requireAllowedMacroRegime: true,
      },
    });

    const momentum = report.entries.find((entry) => entry.strategy === "momentum")!;
    expect(momentum.byMacroRegime.risk_on.tradeCount).toBeGreaterThan(0);
    expect(momentum.byMacroRegime.risk_off.tradeCount).toBeGreaterThan(0);
    expect(momentum.allowedMacroRegimes).toContain("risk_on");
  });

  it("rejects strategies that lose money in risk_off macro regimes when configured", () => {
    const backtest = result();
    const momentumTrades = backtest.trades.filter((item) => item.strategy === "momentum");
    momentumTrades.slice(20).forEach((item) => {
      item.netPnL = -50;
      item.grossPnL = -50;
      item.outcome = "loss";
    });
    backtest.summary.byStrategy.momentum = {
      tradeCount: momentumTrades.length,
      winRate: 0.5,
      totalNetPnL: momentumTrades.reduce((sum, item) => sum + item.netPnL, 0),
      expectancy: 1,
      profitFactor: 1.2,
    };
    const macroRegimeByTradeKey = Object.fromEntries(
      backtest.trades.map((item, index) => [
        tradeMacroLookupKey(item),
        item.strategy === "momentum" && index >= 20 ? "risk_off" : "risk_on",
      ]),
    );
    const report = buildStrategyTournamentReport({
      backtestResult: backtest,
      walkForwardReport: walkForward(backtest),
      macroRegimeByTradeKey,
      gates: {
        minTrades: 30,
        minWinRate: 0.4,
        minProfitFactor: 1,
        minExpectancy: -10,
        minPositiveFolds: 2,
        minPositiveFoldRatio: 0.6,
        rejectNegativeRiskOff: true,
      },
    });

    const momentum = report.entries.find((entry) => entry.strategy === "momentum")!;
    expect(momentum.promotionStatus).toBe("rejected");
    expect(momentum.failureReasons.join(" ")).toContain("risk_off macro regime");
  });

  it("reports and gates event-window performance", () => {
    const backtest = result();
    const momentumTrades = backtest.trades.filter((item) => item.strategy === "momentum");
    momentumTrades.slice(0, 6).forEach((item) => {
      item.netPnL = -40;
      item.grossPnL = -40;
      item.outcome = "loss";
    });
    backtest.summary.byStrategy.momentum = {
      tradeCount: momentumTrades.length,
      winRate: 0.7,
      totalNetPnL: momentumTrades.reduce((sum, item) => sum + item.netPnL, 0),
      expectancy: 8,
      profitFactor: 1.4,
    };
    const eventContextByTradeKey = Object.fromEntries(
      backtest.trades.map((item, index) => [
        tradeMacroLookupKey(item),
        item.strategy === "momentum" && index < 6
          ? ["earnings_window", "pre_earnings", "normal_day", "risk_high"]
          : ["non_earnings_window", "none", "normal_day", "risk_none"],
      ]),
    );

    const report = buildStrategyTournamentReport({
      backtestResult: backtest,
      walkForwardReport: walkForward(backtest),
      eventContextByTradeKey,
      gates: {
        minTrades: 30,
        minWinRate: 0.4,
        minProfitFactor: 1,
        minExpectancy: -10,
        minPositiveFolds: 2,
        minPositiveFoldRatio: 0.6,
        minEarningsWindowExpectancy: 0,
        allowedEventRiskLevels: ["none", "low", "medium"],
      },
    });

    const momentum = report.entries.find((entry) => entry.strategy === "momentum")!;
    expect(momentum.byEventContext.earnings_window.tradeCount).toBe(6);
    expect(momentum.byEventContext.earnings_window.expectancy).toBeLessThan(0);
    expect(momentum.byEventContext.risk_high.tradeCount).toBe(6);
    expect(momentum.promotionStatus).toBe("rejected");
    expect(momentum.failureReasons.join(" ")).toContain("earnings-window expectancy");
    expect(momentum.failureReasons.join(" ")).toContain("event risk level high is not allowed");
  });
});
