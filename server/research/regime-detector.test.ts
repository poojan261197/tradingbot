import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import { buildCurrentResearchMarketRegime, detectResearchMarketRegime } from "./regime-detector";

function spyBars(start: number, step: number, days = 60) {
  return Array.from({ length: days }, (_, index) => {
    const close = start + step * index;
    return {
      timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      close,
    };
  });
}

function vixBars(values: number[]) {
  return values.map((close, index) => ({
    timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
    close,
  }));
}

function universeBreadth(kind: "expanding" | "contracting" | "neutral") {
  const symbols = ["AAA", "BBB", "CCC", "DDD"];
  return symbols.flatMap((symbol, symbolIndex) =>
    Array.from({ length: 252 }, (_, index) => {
      const trend =
        kind === "expanding"
          ? index
          : kind === "contracting"
            ? 252 - index
            : 100 + Math.sin(index / 10) + symbolIndex;
      return {
        symbol,
        timestamp: new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
        close: trend,
        high: trend,
        low: trend,
      };
    }),
  );
}

function researchBar(params: {
  userId?: number;
  symbol: string;
  timestamp: string;
  close: number;
}) {
  return {
    userId: params.userId ?? 1,
    symbol: params.symbol,
    assetType: "stock",
    timeframe: "1Day",
    source: params.symbol === "$VIX" ? "yahoo" : "alpaca",
    timestamp: params.timestamp,
    open: params.close,
    high: params.close,
    low: params.close,
    close: params.close,
    volume: 1000,
    vwap: null,
    tradeCount: null,
    availableAt: params.timestamp,
    fetchedAt: params.timestamp,
    qualityFlagsJson: null,
  };
}

async function insertDailySeries(storage: MemStorage, symbol: string, closes: number[], start = "2026-01-01T00:00:00.000Z") {
  const startDate = new Date(start);
  await storage.upsertResearchMarketBars(1, closes.map((close, index) => {
    const timestamp = new Date(startDate);
    timestamp.setUTCDate(timestamp.getUTCDate() + index);
    return researchBar({ symbol, timestamp: timestamp.toISOString(), close });
  }));
}

describe("research regime detector", () => {
  it("recommends long-only research strategies in bull regimes", () => {
    const regime = detectResearchMarketRegime({
      spyBars: spyBars(100, 1),
      vixBars: vixBars([18, 18, 18, 18]),
      universeBars: universeBreadth("expanding"),
      generatedAt: "2026-06-13T00:00:00.000Z",
    });

    expect(regime.trend).toBe("bull");
    expect(regime.volatility).toBe("normal");
    expect(regime.breadth).toBe("expanding");
    expect(regime.recommendedStrategies).toContain("relative_strength_rotation");
    expect(regime.recommendedStrategies).toContain("earnings_drift");
  });

  it("goes to cash in crisis regimes", () => {
    const regime = detectResearchMarketRegime({
      spyBars: spyBars(120, -2),
      vixBars: vixBars([25, 30, 35, 45]),
      universeBars: universeBreadth("contracting"),
    });

    expect(regime.crisis).toBe(true);
    expect(regime.volatility).toBe("crisis");
    expect(regime.recommendedStrategies).toEqual([]);
    expect(regime.avoidStrategies).toContain("opening_range_breakout");
    expect(regime.avoidStrategies).toContain("vix_mean_reversion");
  });

  it("prefers defensive strategies in bear regimes", () => {
    const regime = detectResearchMarketRegime({
      spyBars: spyBars(160, -1),
      vixBars: vixBars([26, 27, 28, 29]),
      universeBars: universeBreadth("contracting"),
    });

    expect(regime.trend).toBe("bear");
    expect(regime.volatility).toBe("elevated");
    expect(regime.recommendedStrategies).toEqual(["statistical_pairs_trading", "vix_mean_reversion"]);
    expect(regime.avoidStrategies).toContain("relative_strength_rotation");
  });

  it("builds the current regime from storage-backed SPY, VIX, and breadth bars", async () => {
    const storage = new MemStorage();
    const now = new Date("2026-03-15T00:00:00.000Z");
    await insertDailySeries(storage, "SPY", Array.from({ length: 70 }, (_, index) => 100 + index));
    await insertDailySeries(storage, "$VIX", Array.from({ length: 30 }, () => 18), "2026-02-10T00:00:00.000Z");
    for (let symbolIndex = 0; symbolIndex < 12; symbolIndex += 1) {
      await insertDailySeries(
        storage,
        `SYM${symbolIndex}`,
        Array.from({ length: 70 }, (_, index) => 50 + index + symbolIndex),
      );
    }

    const regime = await buildCurrentResearchMarketRegime(storage, 1, {
      now,
      universeSymbols: Array.from({ length: 12 }, (_, index) => `SYM${index}`),
    });

    expect(regime.dataQuality).toBe("full");
    expect(regime.trend).toBe("bull");
    expect(regime.volatility).toBe("normal");
    expect(regime.breadth).toBe("expanding");
    expect(regime.spyAbove20MA).toBe(true);
    expect(regime.spyAbove50MA).toBe(true);
    expect(regime.breadthPct).toBe(1);
    expect(regime.recommendedStrategies).toContain("relative_strength_rotation");
    expect(regime.avoidStrategies).toContain("vix_mean_reversion");
  });

  it("returns insufficient quality when SPY bars are unavailable", async () => {
    const storage = new MemStorage();
    const regime = await buildCurrentResearchMarketRegime(storage, 1, {
      now: new Date("2026-03-15T00:00:00.000Z"),
      universeSymbols: ["AAPL", "MSFT"],
    });

    expect(regime).toMatchObject({
      trend: "unknown",
      dataQuality: "insufficient",
      missingData: expect.arrayContaining(["spy_bars"]),
      message: "Run backfill scripts before regime detection is reliable",
    });
  });
});
