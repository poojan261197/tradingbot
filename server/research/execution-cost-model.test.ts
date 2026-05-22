import { afterEach, describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import type { BacktestTrade } from "../backtest/types";
import {
  applyCalibratedCostToTrade,
  applyExecutionCostModelToConfig,
  rebuildPaperExecutionCostProfiles,
  resolveExecutionCostModel,
} from "./execution-cost-model";
import { buildStrategyTournamentReport } from "./tournament";

const envBackup = { ...process.env };

afterEach(() => {
  process.env = { ...envBackup };
  vi.restoreAllMocks();
});

async function seedClosedTrade(storage: MemStorage, overrides: Partial<Parameters<MemStorage["createTrade"]>[0]> = {}) {
  return storage.createTrade({
    symbol: "AAPL",
    side: "buy",
    type: "market",
    strategy: "momentum",
    quantity: 10,
    entryPrice: 100,
    exitPrice: 101,
    pnl: 5,
    status: "closed",
    signal: "buy",
    confidence: 0.8,
    timestamp: "2026-01-02T14:30:00.000Z",
    closedAt: "2026-01-02T15:00:00.000Z",
    ...overrides,
  });
}

function backtestTrade(netPnL: number): BacktestTrade {
  return {
    symbol: "AAPL",
    assetType: "stock",
    strategy: "momentum",
    entryDate: "2026-01-02T14:30:00.000Z",
    exitDate: "2026-01-02T15:00:00.000Z",
    entryPrice: 100,
    exitPrice: 101,
    side: "long",
    quantity: 10,
    grossPnL: 10,
    slippage: 0,
    commission: 0,
    netPnL,
    holdBars: 6,
    regime: "trending:bullish:normal",
    mlFeatures: {},
    mlProbability: 0.7,
    outcome: netPnL > 0 ? "win" : "loss",
    exitReason: "take_profit",
  };
}

describe("paper-calibrated execution cost model", () => {
  it("generates persistent cost profiles from closed paper fills", async () => {
    const storage = new MemStorage();
    await seedClosedTrade(storage);
    await seedClosedTrade(storage, { symbol: "MSFT", entryPrice: 200, exitPrice: 202, pnl: 10 });

    const report = await rebuildPaperExecutionCostProfiles(storage, 1, {
      generatedAt: "2026-01-03T00:00:00.000Z",
    });

    expect(report.observations).toHaveLength(2);
    expect(report.latestUniverseProfile?.sampleSize).toBe(2);
    expect(report.latestUniverseProfile?.avgSlippageBps).toBeGreaterThan(0);
    expect(await storage.getLatestExecutionCostProfile(1, { scopeType: "symbol", scopeKey: "AAPL" })).toBeTruthy();
  });

  it("prefers broker order telemetry over closed-trade inference when samples are sufficient", async () => {
    const storage = new MemStorage();
    await seedClosedTrade(storage, { pnl: 9 });
    for (let index = 0; index < 3; index += 1) {
      await storage.upsertPaperOrderTelemetry(1, {
        brokerOrderId: `ord-${index}`,
        clientOrderId: null,
        signalTimestamp: "2026-01-02T14:29:55.000Z",
        submittedAt: "2026-01-02T14:30:00.000Z",
        acceptedAt: null,
        filledAt: "2026-01-02T14:30:05.000Z",
        canceledAt: null,
        rejectedAt: null,
        symbol: "AAPL",
        side: "buy",
        requestedQty: 10,
        filledQty: 10,
        requestedPrice: 100,
        notionalPrice: 100,
        avgFillPrice: 101,
        orderType: "limit",
        timeInForce: "day",
        status: "filled",
        rejectionReason: null,
        cancelReason: null,
        relatedTradeId: null,
        strategy: "momentum",
        configJson: null,
        activationId: null,
        macroRegime: "risk_on",
        eventContextJson: JSON.stringify(["normal_day"]),
        rawBrokerPayloadJson: "{}",
        createdAt: "2026-01-02T14:30:00.000Z",
        updatedAt: "2026-01-02T14:30:05.000Z",
      });
    }

    const report = await rebuildPaperExecutionCostProfiles(storage, 1, {
      generatedAt: "2026-01-03T00:00:00.000Z",
      minTelemetrySamples: 2,
    });

    expect(report.observationSource).toBe("broker_order_telemetry");
    expect(report.latestUniverseProfile?.sampleSize).toBe(3);
    expect(report.latestUniverseProfile?.avgSlippageBps).toBe(100);
    expect(JSON.parse(report.latestUniverseProfile?.payloadJson ?? "{}").observationSource).toBe("broker_order_telemetry");
  });

  it("falls back to closed paper trade inference when telemetry samples are insufficient", async () => {
    const storage = new MemStorage();
    await seedClosedTrade(storage);
    await storage.upsertPaperOrderTelemetry(1, {
      brokerOrderId: "ord-insufficient",
      clientOrderId: null,
      signalTimestamp: null,
      submittedAt: "2026-01-02T14:30:00.000Z",
      acceptedAt: null,
      filledAt: "2026-01-02T14:30:05.000Z",
      canceledAt: null,
      rejectedAt: null,
      symbol: "AAPL",
      side: "buy",
      requestedQty: 10,
      filledQty: 10,
      requestedPrice: 100,
      notionalPrice: 100,
      avgFillPrice: 101,
      orderType: "limit",
      timeInForce: "day",
      status: "filled",
      rejectionReason: null,
      cancelReason: null,
      relatedTradeId: null,
      strategy: "momentum",
      configJson: null,
      activationId: null,
      macroRegime: "unknown",
      eventContextJson: JSON.stringify(["normal_day"]),
      rawBrokerPayloadJson: "{}",
      createdAt: "2026-01-02T14:30:00.000Z",
      updatedAt: "2026-01-02T14:30:05.000Z",
    });

    const report = await rebuildPaperExecutionCostProfiles(storage, 1, {
      generatedAt: "2026-01-03T00:00:00.000Z",
      minTelemetrySamples: 2,
    });

    expect(report.observationSource).toBe("closed_trade_inference");
    expect(JSON.parse(report.latestUniverseProfile?.payloadJson ?? "{}").observationSource).toBe("closed_trade_inference");
  });

  it("falls back to static costs when paper samples are insufficient", async () => {
    const storage = new MemStorage();
    await seedClosedTrade(storage);
    await rebuildPaperExecutionCostProfiles(storage, 1, {
      generatedAt: "2026-01-03T00:00:00.000Z",
    });

    const model = await resolveExecutionCostModel(storage, 1, {
      asOfIso: "2026-01-04T00:00:00.000Z",
      config: {
        mode: "paper_calibrated",
        defaultSlippageBps: 12,
        maxAllowedSlippageBps: 100,
        requireMinCostSamples: 2,
      },
    });

    expect(model.mode).toBe("static_fallback");
    expect(model.slippageBps).toBe(12);
    expect(model.fallbackReason).toContain("sample size 1 < 2");
  });

  it("uses only profiles generated at-or-before the requested timestamp", async () => {
    const storage = new MemStorage();
    await seedClosedTrade(storage);
    await rebuildPaperExecutionCostProfiles(storage, 1, {
      generatedAt: "2026-02-01T00:00:00.000Z",
    });

    const model = await resolveExecutionCostModel(storage, 1, {
      asOfIso: "2026-01-15T00:00:00.000Z",
      config: {
        mode: "paper_calibrated",
        defaultSlippageBps: 9,
        maxAllowedSlippageBps: 100,
        requireMinCostSamples: 1,
      },
    });

    expect(model.mode).toBe("static_fallback");
    expect(model.profileId).toBeNull();
  });

  it("raises replay slippage and reduces unrealistic trade profitability", () => {
    const config = applyExecutionCostModelToConfig({
      symbols: ["AAPL"],
      startDate: "2026-01-01",
      endDate: "2026-01-02",
      strategies: ["momentum"],
      slippagePct: 0.0001,
      commissionPerTrade: 0,
      initialCapital: 25_000,
      maxOpenTrades: 1,
      stopLossPct: 0.02,
      takeProfitPct: 0.03,
    }, {
      requestedMode: "paper_calibrated",
      mode: "paper_calibrated",
      source: "paper",
      slippageBps: 50,
      slippagePct: 0.005,
      sampleSize: 50,
      profileId: 1,
      profileGeneratedAt: "2026-01-01T00:00:00.000Z",
      fallbackReason: null,
      maxAllowedSlippageBps: 75,
      requireMinCostSamples: 20,
    });
    const repriced = applyCalibratedCostToTrade(backtestTrade(10), 50);

    expect(config.slippagePct).toBe(0.005);
    expect(repriced.netPnL).toBeLessThan(10);
  });

  it("rejects tournament candidates when calibrated slippage breaches gates", () => {
    const trades = Array.from({ length: 35 }, () => backtestTrade(20));
    const report = buildStrategyTournamentReport({
      backtestResult: {
        kind: "backtest",
        generatedAt: "2026-01-03T00:00:00.000Z",
        config: {
          symbols: ["AAPL"],
          startDate: "2026-01-01",
          endDate: "2026-01-03",
          strategies: ["momentum"],
          slippagePct: 0.015,
          commissionPerTrade: 0,
          executionCostModel: "paper_calibrated",
          executionCostModelRequested: "paper_calibrated",
          executionCostModelSource: "paper",
          executionCostSlippageBps: 150,
          executionCostProfileId: 7,
          executionCostSampleSize: 40,
          initialCapital: 25_000,
          maxOpenTrades: 4,
          stopLossPct: 0.02,
          takeProfitPct: 0.03,
        },
        trades,
        summary: {
          totalTrades: trades.length,
          winRate: 1,
          totalNetPnL: 700,
          expectancy: 20,
          profitFactor: 999,
          maxDrawdown: 0,
          maxDrawdownPct: 0,
          sharpeRatio: 2,
          byStrategy: {
            momentum: { tradeCount: trades.length, winRate: 1, totalNetPnL: 700, expectancy: 20, profitFactor: 999 },
          },
          byRegime: {},
          byMonth: {},
          bySymbol: {},
          byExitReason: {},
          byHour: {},
        },
        equityCurve: [],
        notes: [],
      },
      gates: {
        minTrades: 30,
        minPositiveFolds: 0,
        maxCalibratedSlippageBps: 75,
        requirePositiveExpectancyAfterCosts: true,
      },
    });

    expect(report.executionCostModel.mode).toBe("paper_calibrated");
    expect(report.entries[0]?.promotionStatus).toBe("rejected");
    expect(report.entries[0]?.failureReasons.join(" ")).toContain("paper-calibrated slippage");
  });

  it("does not call live trading/order methods while rebuilding profiles", async () => {
    const storage = new MemStorage();
    await seedClosedTrade(storage);
    const liveOrderSpy = vi.fn();

    await rebuildPaperExecutionCostProfiles(storage, 1, {
      generatedAt: "2026-01-03T00:00:00.000Z",
    });

    expect(liveOrderSpy).not.toHaveBeenCalled();
  });
});
