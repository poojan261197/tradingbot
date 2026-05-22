import { afterEach, describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  EventBackfillError,
  backfillResearchEvents,
  mapEarningsEvents,
  type EarningsProviderClient,
} from "./event-backfill";
import { parseEventBackfillArgs } from "../scripts/research-backfill-events";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

describe("event research backfill", () => {
  it("upserts and deduplicates source-aware earnings events", async () => {
    const storage = new MemStorage();
    const fetchedAt = "2026-05-01T00:00:00.000Z";
    const rows = mapEarningsEvents({
      userId: 1,
      provider: "finnhub",
      fetchedAt,
      events: [
        {
          symbol: "AAPL",
          date: "2026-05-05",
          hour: "bmo",
          epsActual: 2.1,
          epsEstimate: 2,
          sourceId: "aapl-2026-05-05",
        },
      ],
    });

    expect(await storage.upsertResearchEvents(1, rows)).toBe(1);
    expect(await storage.upsertResearchEvents(1, rows)).toBe(1);
    const stored = await storage.getResearchEvents(1, {
      category: "earnings",
      subjectKey: "AAPL",
      startIso: "2026-05-01T00:00:00.000Z",
      endIso: "2026-05-10T00:00:00.000Z",
    });

    expect(stored).toHaveLength(1);
    expect(stored[0]!.provider).toBe("finnhub");
    expect(JSON.parse(stored[0]!.payloadJson).epsSurprise).toBeCloseTo(0.1);
  });

  it("does not call disabled providers", async () => {
    const storage = new MemStorage();
    const fetchEarnings = vi.fn();
    const disabledClient: EarningsProviderClient = {
      name: "finnhub",
      enabled: false,
      fetchEarnings,
    };

    await expect(
      backfillResearchEvents(storage, {
        userId: 1,
        start: "2026-01-01",
        end: "2026-01-31",
        symbols: ["AAPL"],
        sources: ["finnhub"],
      }, [disabledClient]),
    ).rejects.toThrow(/No event providers are enabled/);
    expect(fetchEarnings).not.toHaveBeenCalled();
  });

  it("fails cleanly when a provider flag is enabled but the API key is missing", async () => {
    process.env.RESEARCH_FINNHUB_ENABLED = "true";
    delete process.env.FINNHUB_API_KEY;
    const storage = new MemStorage();

    await expect(
      backfillResearchEvents(storage, {
        userId: 1,
        start: "2026-01-01",
        end: "2026-01-31",
        symbols: ["AAPL"],
        sources: ["finnhub"],
      }),
    ).rejects.toThrow(/FINNHUB_API_KEY is required/);
  });

  it("preserves manual macro events when an optional earnings provider fails", async () => {
    process.env.RESEARCH_FINNHUB_ENABLED = "true";
    process.env.FINNHUB_API_KEY = "test-key";
    const storage = new MemStorage();
    const failingClient: EarningsProviderClient = {
      name: "finnhub",
      enabled: true,
      fetchEarnings: vi.fn(async () => {
        throw new EventBackfillError("provider down", 502);
      }),
    };

    const report = await backfillResearchEvents(storage, {
      userId: 1,
      start: "2026-01-01",
      end: "2026-01-31",
      symbols: ["AAPL"],
      sources: ["manual", "finnhub"],
    }, [failingClient]);

    expect(report.errors[0]?.message).toContain("provider down");
    expect(report.upserted).toBeGreaterThan(0);
    const stored = await storage.getResearchEvents(1, { category: "economic_event", subjectKey: "US_MACRO" });
    expect(stored.length).toBeGreaterThan(0);
  });

  it("parses CLI event backfill arguments and rejects unknown providers", () => {
    expect(parseEventBackfillArgs([
      "--start", "2026-01-01",
      "--end", "2026-01-31",
      "--symbols", "AAPL,MSFT",
      "--sources", "manual,finnhub",
    ])).toMatchObject({
      start: "2026-01-01",
      end: "2026-01-31",
      symbols: ["AAPL", "MSFT"],
      sources: ["manual", "finnhub"],
    });

    expect(() => parseEventBackfillArgs([
      "--start", "2026-01-01",
      "--end", "2026-01-31",
      "--sources", "unknown",
    ])).toThrow(/Unsupported --sources/);
  });
});
