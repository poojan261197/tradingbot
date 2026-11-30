import { afterEach, describe, expect, it } from "vitest";
import { buildPreRestartCheckReport } from "./pre-restart-check";

const originalRecoveryFlag = process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL;

afterEach(() => {
  if (originalRecoveryFlag === undefined) {
    delete process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL;
  } else {
    process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL = originalRecoveryFlag;
  }
});

function trade(overrides: Record<string, unknown>) {
  return {
    id: 1,
    userId: 1,
    symbol: "AAPL",
    side: "buy",
    type: "stock",
    strategy: "test",
    quantity: 1,
    entryPrice: 100,
    exitPrice: null,
    pnl: null,
    status: "open",
    signal: "test",
    confidence: 1,
    mlProbability: null,
    mlConfidence: null,
    mlDecision: null,
    mlThreshold: null,
    mlModel: null,
    mlFeaturesJson: null,
    explorationTrade: 0,
    timestamp: "2026-05-19T13:31:00.000Z",
    closedAt: null,
    pendingCloseOrderId: null,
    pendingCloseSince: null,
    ...overrides,
  } as any;
}

function brokerPosition(overrides: Record<string, unknown>) {
  return {
    asset_id: "asset",
    symbol: "AAPL",
    exchange: "NYSE",
    asset_class: "us_equity",
    avg_entry_price: "100",
    qty: "1",
    side: "long",
    market_value: "100",
    cost_basis: "100",
    unrealized_pl: "0",
    unrealized_plpc: "0",
    current_price: "100",
    lastday_price: "100",
    change_today: "0",
    ...overrides,
  } as any;
}

function storageFixture(overrides: {
  openTrades?: any[];
  todayTrades?: any[];
  circuitStatus?: string;
  reconciliationStatus?: string;
  divergenceCount?: number;
  externalPositions?: any[];
} = {}) {
  return {
    getOpenTrades: async () => overrides.openTrades ?? [],
    getTradesForTorontoDay: async () => overrides.todayTrades ?? [],
    getCircuitBreakerState: async () => ({
      id: 1,
      userId: 1,
      date: "2026-05-19",
      status: overrides.circuitStatus ?? "active",
      tripReason: null,
      tripTime: null,
      resumeTime: null,
      lastResetTime: null,
      dailyStartEquity: 100_000,
      currentEquity: 100_000,
      dailyLossPct: 0,
      consecutiveLosses: 0,
      tradesBlockedToday: 0,
      updatedAt: "2026-05-19T13:00:00.000Z",
      manualResetsToday: 0,
    }),
    getLatestReconciliation: async () => ({
      id: 1,
      userId: 1,
      checkedAt: "2026-05-19T13:00:00.000Z",
      brokerPositionCount: 0,
      dbPositionCount: 0,
      divergenceCount: overrides.divergenceCount ?? 0,
      divergenceDetails: null,
      status: overrides.reconciliationStatus ?? "clean",
      resolvedCount: 0,
      errorMessage: null,
    }),
    getActiveExternalBrokerPositions: async () => overrides.externalPositions ?? [],
  };
}

describe("pre-restart reconciliation check", () => {
  it("passes when broker and DB positions match", async () => {
    const report = await buildPreRestartCheckReport(storageFixture({
      openTrades: [trade({ symbol: "AAPL", quantity: 2 })],
    }), {
      now: new Date("2026-05-19T14:00:00.000Z"),
      brokerPositions: [brokerPosition({ symbol: "AAPL", qty: "2", market_value: "200" })],
      overlappingTickWarningLines: [],
    });

    expect(report.status).toBe("pass");
    expect(report.matchedPositions).toEqual([{ symbol: "AAPL", brokerQty: 2, dbQty: 2 }]);
  });

  it("fails when broker has a material position missing from DB", async () => {
    const report = await buildPreRestartCheckReport(storageFixture(), {
      now: new Date("2026-05-19T14:00:00.000Z"),
      brokerPositions: [brokerPosition({ symbol: "SMH", qty: "1", market_value: "537" })],
      overlappingTickWarningLines: [],
    });

    expect(report.status).toBe("fail");
    expect(report.brokerOnlyPositions.map((position) => position.symbol)).toEqual(["SMH"]);
    expect(report.restartRecommendation).toContain("Do not perform an ordinary restart");
  });

  it("passes acknowledged unmanaged broker positions without treating them as bot exposure", async () => {
    const report = await buildPreRestartCheckReport(storageFixture({
      externalPositions: [{ symbol: "SMH" }],
    }), {
      now: new Date("2026-05-19T14:00:00.000Z"),
      brokerPositions: [brokerPosition({ symbol: "SMH", qty: "1", market_value: "537" })],
      overlappingTickWarningLines: [],
    });

    expect(report.status).toBe("pass");
    expect(report.brokerOnlyPositions).toHaveLength(0);
    expect(report.acknowledgedExternalPositions.map((position) => position.symbol)).toEqual(["SMH"]);
  });

  it("reports same-day recovery block for broker-only symbols with closed trades", async () => {
    process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL = "false";

    const report = await buildPreRestartCheckReport(storageFixture({
      todayTrades: [
        trade({
          id: 1691,
          symbol: "SMH",
          quantity: 1,
          status: "closed",
          closedAt: "2026-05-19T13:32:00.000Z",
        }),
      ],
      reconciliationStatus: "diverged",
      divergenceCount: 1,
    }), {
      now: new Date("2026-05-19T14:00:00.000Z"),
      brokerPositions: [brokerPosition({ symbol: "SMH", qty: "1", market_value: "537" })],
      overlappingTickWarningLines: [],
    });

    expect(report.status).toBe("fail");
    expect(report.symbolsBlockedFromRecovery).toEqual([
      {
        symbol: "SMH",
        reason: "Same-day closed bot trade exists and RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL is false.",
        sameDayTradeIds: [1691],
      },
    ]);
  });

  it("does not fail on dust-sized crypto residuals", async () => {
    const report = await buildPreRestartCheckReport(storageFixture(), {
      now: new Date("2026-05-19T14:00:00.000Z"),
      brokerPositions: [
        brokerPosition({
          symbol: "BTCUSD",
          asset_class: "crypto",
          qty: "-0.00000639",
          market_value: "-0.49",
        }),
      ],
      overlappingTickWarningLines: [],
    });

    expect(report.status).toBe("pass");
    expect(report.brokerOnlyPositions).toHaveLength(0);
    expect(report.ignoredBrokerDustPositions.map((position) => position.symbol)).toEqual(["BTCUSD"]);
  });

  it("warns on repeated overlapping tick logs", async () => {
    const report = await buildPreRestartCheckReport(storageFixture(), {
      now: new Date("2026-05-19T14:00:00.000Z"),
      brokerPositions: [],
      overlappingTickWarningLines: [
        "Previous trading tick still running",
        "Previous trading tick still running",
        "Previous trading tick still running",
      ],
    });

    expect(report.status).toBe("warn");
    expect(report.reasons.join(" ")).toContain("overlapping tick");
  });

  it("fails when DB has an open trade missing from broker positions", async () => {
    const report = await buildPreRestartCheckReport(storageFixture({
      openTrades: [trade({ symbol: "MSFT", quantity: 1 })],
    }), {
      now: new Date("2026-05-19T14:00:00.000Z"),
      brokerPositions: [],
      overlappingTickWarningLines: [],
    });

    expect(report.status).toBe("fail");
    expect(report.dbOnlyPositions.map((position) => position.symbol)).toEqual(["MSFT"]);
  });
});
