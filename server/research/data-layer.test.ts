import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  buildResearchEvent,
  detectStaleBars,
  eventIsUsableAsOf,
  fetchFromEnabledProvider,
  mapHistoricalBarsToResearchRows,
} from "./data-layer";

describe("research data layer", () => {
  it("does not call disabled providers and falls back to the first enabled source with rows", async () => {
    const disabledFetch = vi.fn(async () => [{ value: "disabled" }]);
    const emptyFetch = vi.fn(async () => []);
    const fallbackFetch = vi.fn(async () => [{ value: "ok" }]);

    const result = await fetchFromEnabledProvider([
      { name: "polygon", enabled: false, fetch: disabledFetch },
      { name: "alpha_vantage", enabled: true, fetch: emptyFetch },
      { name: "alpaca", enabled: true, fetch: fallbackFetch },
    ]);

    expect(disabledFetch).not.toHaveBeenCalled();
    expect(emptyFetch).toHaveBeenCalledOnce();
    expect(fallbackFetch).toHaveBeenCalledOnce();
    expect(result.provider).toBe("alpaca");
    expect(result.rows).toEqual([{ value: "ok" }]);
  });

  it("upserts source-aware historical bars and deduplicates by symbol/timeframe/source/timestamp", async () => {
    const storage = new MemStorage();
    const fetchedAt = "2026-01-01T14:35:00.000Z";
    const rows = mapHistoricalBarsToResearchRows({
      userId: 1,
      symbol: "AAPL",
      assetType: "stock",
      timeframe: "5Min",
      source: "alpaca",
      fetchedAt,
      bars: [
        { t: "2026-01-01T14:30:00.000Z", o: 100, h: 102, l: 99, c: 101, v: 1000, n: 7, vw: 100.5 },
      ],
      availabilityDelayMs: 60_000,
    });

    await storage.upsertResearchMarketBars(1, rows);
    await storage.upsertResearchMarketBars(1, [{ ...rows[0]!, close: 103 }]);

    const stored = await storage.getResearchMarketBars(1, {
      symbol: "AAPL",
      timeframe: "5Min",
      source: "alpaca",
      startIso: "2026-01-01T00:00:00.000Z",
      endIso: "2026-01-02T00:00:00.000Z",
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.close).toBe(103);
    expect(stored[0]!.availableAt).toBe("2026-01-01T14:31:00.000Z");
  });

  it("detects stale bars and applies event availability rules", () => {
    expect(
      detectStaleBars(
        [{ timestamp: "2026-01-01T14:30:00.000Z", availableAt: "2026-01-01T14:31:00.000Z" }],
        "2026-01-01T14:40:00.000Z",
        15,
      ).stale,
    ).toBe(false);
    expect(
      detectStaleBars(
        [{ timestamp: "2026-01-01T14:30:00.000Z", availableAt: "2026-01-01T14:31:00.000Z" }],
        "2026-01-01T15:30:00.000Z",
        15,
      ).stale,
    ).toBe(true);

    const event = buildResearchEvent({
      userId: 1,
      category: "news_sentiment",
      provider: "alpha_vantage",
      subjectKey: "AAPL",
      eventTime: "2026-01-01T14:00:00.000Z",
      availableAt: "2026-01-01T14:05:00.000Z",
      fetchedAt: "2026-01-01T14:10:00.000Z",
      payload: { score: 0.3 },
    });
    expect(eventIsUsableAsOf(event as never, "2026-01-01T14:04:59.000Z")).toBe(false);
    expect(eventIsUsableAsOf(event as never, "2026-01-01T14:05:00.000Z")).toBe(true);
  });
});
