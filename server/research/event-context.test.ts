import { describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import { buildResearchEvent } from "./data-layer";
import {
  eventContextLabels,
  getEventWindowFlagsAsOf,
  getEventsAsOf,
  getNearestEarningsEventAsOf,
} from "./event-context";

describe("event context lookup", () => {
  it("uses only events available as of the trade timestamp", async () => {
    const storage = new MemStorage();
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
        subjectKey: "AAPL",
        eventTime: "2026-03-06T12:00:00.000Z",
        availableAt: "2026-03-06T13:00:00.000Z",
        fetchedAt: "2026-03-06T13:00:00.000Z",
        payload: { eventType: "earnings", riskLevel: "high", note: "future leak" },
      }),
      buildResearchEvent({
        userId: 1,
        category: "economic_event",
        provider: "manual",
        subjectKey: "US_MACRO",
        eventTime: "2026-03-04T13:30:00.000Z",
        availableAt: "2026-03-04T13:00:00.000Z",
        fetchedAt: "2026-03-01T00:00:00.000Z",
        payload: { eventType: "CPI", riskLevel: "high" },
      }),
    ]);

    const flags = await getEventWindowFlagsAsOf(storage, 1, {
      symbol: "AAPL",
      asOfIso: "2026-03-04T14:30:00.000Z",
      earningsWindowDays: 3,
    });

    expect(flags.isEarningsWindow).toBe(true);
    expect(flags.daysToEarnings).toBe(1);
    expect(flags.earningsPhase).toBe("pre_earnings");
    expect(flags.isMajorMacroEventDay).toBe(true);
    expect(flags.eventRiskLevel).toBe("high");
    expect(flags.eventTypes).toContain("earnings");
    expect(flags.eventTypes).toContain("CPI");
    expect(eventContextLabels(flags)).toEqual(
      expect.arrayContaining(["earnings_window", "pre_earnings", "macro_event_day", "risk_high"]),
    );

    const visible = await getEventsAsOf(storage, 1, {
      symbol: "AAPL",
      startIso: "2026-03-01T00:00:00.000Z",
      endIso: "2026-03-10T00:00:00.000Z",
      asOfIso: "2026-03-04T14:30:00.000Z",
      categories: ["earnings"],
    });
    expect(visible).toHaveLength(1);
    expect(visible[0]!.eventTime).toBe("2026-03-05T12:00:00.000Z");
  });

  it("finds nearest earnings without looking at unavailable calendar rows", async () => {
    const storage = new MemStorage();
    await storage.upsertResearchEvents(1, [
      buildResearchEvent({
        userId: 1,
        category: "earnings",
        provider: "fmp",
        subjectKey: "MSFT",
        eventTime: "2026-04-20T21:00:00.000Z",
        availableAt: "2026-04-19T00:00:00.000Z",
        fetchedAt: "2026-04-19T00:00:00.000Z",
        payload: { eventType: "earnings", riskLevel: "high" },
      }),
      buildResearchEvent({
        userId: 1,
        category: "earnings",
        provider: "fmp",
        subjectKey: "MSFT",
        eventTime: "2026-04-18T21:00:00.000Z",
        availableAt: "2026-04-21T00:00:00.000Z",
        fetchedAt: "2026-04-21T00:00:00.000Z",
        payload: { eventType: "earnings", riskLevel: "high", note: "unavailable closer row" },
      }),
    ]);

    const nearest = await getNearestEarningsEventAsOf(
      storage,
      1,
      "MSFT",
      "2026-04-19T14:30:00.000Z",
      7,
    );

    expect(nearest?.event.eventTime).toBe("2026-04-20T21:00:00.000Z");
    expect(nearest?.daysFromTrade).toBe(1);
  });
});
