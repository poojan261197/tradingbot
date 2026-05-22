import { describe, expect, it } from "vitest";
import { evaluateResearchExecutionSafety } from "./safety-rules";

const baseConfig = {
  maxOpenTrades: 5,
  symbolCooldownMinutes: 30,
  maxSectorExposurePct: 0.25,
  maxCorrelation: 0.82,
  reduceCorrelationAt: 0.6,
  correlationLookback: 6,
  optionsEnabled: false,
  minExpectedValuePct: 0.002,
  marketOpen: true,
  lateDayCutoffIso: null,
};

const basePortfolio = {
  buyingPower: 10_000,
  portfolioValue: 100_000,
  openPositions: [],
  recentClosedAtBySymbol: {},
  priceHistory: {},
};

describe("research execution safety rules", () => {
  it("blocks max-open, duplicate, cooldown, sector, buying-power, EV, market-closed, and late-day failures", () => {
    const decision = evaluateResearchExecutionSafety({
      intent: {
        symbol: "AAPL",
        side: "buy",
        assetType: "stock",
        quantity: 200,
        limitPrice: 100,
        expectedValuePct: 0.001,
        nowIso: "2026-01-01T20:00:00.000Z",
      },
      portfolio: {
        ...basePortfolio,
        buyingPower: 5_000,
        openPositions: [
          { symbol: "AAPL", marketValue: 10_000 },
          { symbol: "MSFT", marketValue: 10_000 },
          { symbol: "NVDA", marketValue: 10_000 },
          { symbol: "GOOGL", marketValue: 10_000 },
          { symbol: "AMZN", marketValue: 10_000 },
        ],
        recentClosedAtBySymbol: { AAPL: "2026-01-01T19:45:00.000Z" },
      },
      config: {
        ...baseConfig,
        marketOpen: false,
        lateDayCutoffIso: "2026-01-01T19:55:00.000Z",
      },
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reasons.join(" ")).toContain("Market is closed");
    expect(decision.reasons.join(" ")).toContain("Late-day cutoff");
    expect(decision.reasons.join(" ")).toContain("Max open trades");
    expect(decision.reasons.join(" ")).toContain("Duplicate position");
    expect(decision.reasons.join(" ")).toContain("Symbol cooldown");
    expect(decision.reasons.join(" ")).toContain("buying power");
    expect(decision.reasons.join(" ")).toContain("Expected value");
    expect(decision.reasons.join(" ")).toContain("Sector exposure cap");
  });

  it("blocks crypto shorts and options unless explicitly enabled", () => {
    expect(
      evaluateResearchExecutionSafety({
        intent: {
          symbol: "BTC/USD",
          side: "sell",
          assetType: "crypto",
          quantity: 1,
          limitPrice: 100,
          expectedValuePct: 0.01,
          nowIso: "2026-01-01T12:00:00.000Z",
        },
        portfolio: basePortfolio,
        config: baseConfig,
      }).reasons.join(" "),
    ).toContain("Crypto is long-only");

    expect(
      evaluateResearchExecutionSafety({
        intent: {
          symbol: "AAPL260117C00100000",
          side: "buy",
          assetType: "option",
          quantity: 1,
          limitPrice: 2,
          expectedValuePct: 0.01,
          nowIso: "2026-01-01T15:00:00.000Z",
        },
        portfolio: basePortfolio,
        config: baseConfig,
      }).reasons.join(" "),
    ).toContain("Options are disabled");
  });

  it("blocks or reduces for correlation risk", () => {
    const priceHistory = {
      AAPL: [100, 101, 102, 103, 104, 105, 106],
      MSFT: [200, 202, 204, 206, 208, 210, 212],
    };
    const blocked = evaluateResearchExecutionSafety({
      intent: {
        symbol: "AAPL",
        side: "buy",
        assetType: "stock",
        quantity: 1,
        limitPrice: 100,
        expectedValuePct: 0.01,
        nowIso: "2026-01-01T15:00:00.000Z",
      },
      portfolio: {
        ...basePortfolio,
        openPositions: [{ symbol: "MSFT", marketValue: 1_000 }],
        priceHistory,
      },
      config: baseConfig,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("correlation risk");

    const reduced = evaluateResearchExecutionSafety({
      intent: {
        symbol: "AAPL",
        side: "buy",
        assetType: "stock",
        quantity: 1,
        limitPrice: 100,
        expectedValuePct: 0.01,
        nowIso: "2026-01-01T15:00:00.000Z",
      },
      portfolio: {
        ...basePortfolio,
        openPositions: [{ symbol: "MSFT", marketValue: 1_000 }],
        priceHistory,
      },
      config: { ...baseConfig, maxCorrelation: 1.1 },
    });
    expect(reduced.allowed).toBe(true);
    expect(reduced.sizeMultiplier).toBeLessThan(1);
  });
});
