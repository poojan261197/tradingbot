import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  analyzeResearchBars,
  buildDataQualityReport,
  runDataQualityReport,
} from "./data-quality";
import { buildResearchEvent } from "./data-layer";

const NOW = "2026-05-19T14:30:00.000Z";

function bar(overrides: Partial<Parameters<MemStorage["upsertResearchMarketBars"]>[1][number]> = {}) {
  return {
    userId: 1,
    symbol: "AAPL",
    assetType: "stock",
    timeframe: "5Min",
    source: "alpaca",
    timestamp: "2026-05-19T14:25:00.000Z",
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    volume: 1000,
    vwap: null,
    tradeCount: null,
    availableAt: "2026-05-19T14:25:05.000Z",
    fetchedAt: NOW,
    qualityFlagsJson: null,
    ...overrides,
  };
}

async function seedGoodContext(storage: MemStorage) {
  await storage.upsertResearchEvents(1, [
    buildResearchEvent({
      userId: 1,
      category: "macro_regime",
      provider: "fred",
      subjectKey: "US_MACRO",
      eventTime: "2026-05-18T00:00:00.000Z",
      availableAt: "2026-05-18T00:00:00.000Z",
      fetchedAt: "2026-05-18T00:00:00.000Z",
      payload: { derived: { overallMacroRegime: "risk_on" } },
    }),
    buildResearchEvent({
      userId: 1,
      category: "economic_event",
      provider: "manual",
      subjectKey: "US_MACRO",
      eventTime: "2026-05-19T13:30:00.000Z",
      availableAt: "2026-05-18T00:00:00.000Z",
      fetchedAt: "2026-05-18T00:00:00.000Z",
      payload: { eventType: "CPI" },
    }),
  ]);
}

describe("research data quality gates", () => {
  it("detects missing bars", async () => {
    const storage = new MemStorage();
    await seedGoodContext(storage);

    const report = await buildDataQualityReport(storage, 1, {
      symbols: ["AAPL"],
      startIso: "2026-05-19T14:00:00.000Z",
      endIso: NOW,
      asOfIso: NOW,
    });

    expect(report.status).toBe("fail");
    expect(report.blockingReasons.some((reason) => reason.includes("No OHLCV bars"))).toBe(true);
  });

  it("detects duplicate bars from raw bar analysis", () => {
    const rows = [
      bar({ id: 1 } as any),
      bar({ id: 2 } as any),
    ] as any;

    const report = analyzeResearchBars({
      bars: rows,
      symbol: "AAPL",
      timeframe: "5Min",
      source: "alpaca",
      startIso: "2026-05-19T14:00:00.000Z",
      endIso: NOW,
      asOfIso: NOW,
      maxBarStalenessMinutes: 30,
      maxPriceJumpPct: 0.35,
    });

    expect(report.issues.some((issue) => issue.code === "duplicate_bar")).toBe(true);
  });

  it("ignores expected overnight intraday session gaps but flags gaps during the regular session", () => {
    const overnight = analyzeResearchBars({
      bars: [
        bar({ timestamp: "2026-05-18T19:55:00.000Z" } as any),
        bar({ timestamp: "2026-05-19T13:30:00.000Z" } as any),
      ],
      symbol: "AAPL",
      timeframe: "5Min",
      source: "alpaca",
      startIso: "2026-05-18T19:00:00.000Z",
      endIso: NOW,
      asOfIso: NOW,
      maxBarStalenessMinutes: 60,
      maxPriceJumpPct: 0.35,
    });
    const intraday = analyzeResearchBars({
      bars: [
        bar({ timestamp: "2026-05-19T14:30:00.000Z" } as any),
        bar({ timestamp: "2026-05-19T14:45:00.000Z" } as any),
      ],
      symbol: "AAPL",
      timeframe: "5Min",
      source: "alpaca",
      startIso: "2026-05-19T14:00:00.000Z",
      endIso: NOW,
      asOfIso: NOW,
      maxBarStalenessMinutes: 60,
      maxPriceJumpPct: 0.35,
    });

    expect(overnight.issues.some((item) => item.code === "missing_bar_range")).toBe(false);
    expect(intraday.issues.some((item) => item.code === "missing_bar_range")).toBe(true);
  });

  it("detects stale market bars", async () => {
    const storage = new MemStorage();
    await seedGoodContext(storage);
    await storage.upsertResearchMarketBars(1, [
      bar({
        timestamp: "2026-05-18T14:25:00.000Z",
        availableAt: "2026-05-18T14:25:05.000Z",
      }),
    ]);

    const report = await buildDataQualityReport(storage, 1, {
      symbols: ["AAPL"],
      startIso: "2026-05-18T14:00:00.000Z",
      endIso: NOW,
      asOfIso: NOW,
      maxBarStalenessMinutes: 60,
    });

    expect(report.status).toBe("fail");
    expect(report.issues.some((issue) => issue.code === "stale_latest_bar")).toBe(true);
  });

  it("detects invalid OHLC relationships and zero prices", async () => {
    const storage = new MemStorage();
    await seedGoodContext(storage);
    await storage.upsertResearchMarketBars(1, [
      bar({ high: 99, low: 102 }),
      bar({
        timestamp: "2026-05-19T14:30:00.000Z",
        open: 0,
        high: 0,
        low: 0,
        close: 0,
      }),
    ]);

    const report = await buildDataQualityReport(storage, 1, {
      symbols: ["AAPL"],
      startIso: "2026-05-19T14:00:00.000Z",
      endIso: NOW,
      asOfIso: NOW,
    });

    expect(report.issues.some((issue) => issue.code === "invalid_ohlc_relationship")).toBe(true);
    expect(report.issues.some((issue) => issue.code === "zero_price")).toBe(true);
  });

  it("warns on missing macro/event coverage and persists reports", async () => {
    const storage = new MemStorage();
    await storage.upsertResearchMarketBars(1, [bar()]);

    const result = await runDataQualityReport(storage, 1, {
      symbols: ["AAPL"],
      startIso: "2026-05-19T14:00:00.000Z",
      endIso: NOW,
      asOfIso: NOW,
    });

    expect(result.row.method).toBe("research_data_quality");
    expect(result.report.warningReasons.some((reason) => reason.includes("No macro regime snapshots"))).toBe(true);
    expect(result.report.warningReasons.some((reason) => reason.includes("No earnings or economic calendar events"))).toBe(true);
  });

  it("does not call live/order paths", async () => {
    const storage = new MemStorage();
    const placeOrder = vi.fn();

    await buildDataQualityReport(Object.assign(storage, { placeOrder }) as any, 1, {
      symbols: ["AAPL"],
      asOfIso: NOW,
    });

    expect(placeOrder).not.toHaveBeenCalled();
  });
});

