import { describe, expect, it, vi } from "vitest";
import type { InsertResearchEvent, ResearchEventRow, ResearchMarketBarRow } from "@shared/schema";
import {
  RAYNER_FORWARD_CATEGORY,
  RAYNER_FORWARD_CONFIG_HASH,
  RAYNER_FORWARD_PROVIDER,
  runRaynerForwardObserver,
  type RaynerForwardPayload,
} from "./rayner-forward-observer";
import { RaynerForwardObserverScheduler, readRaynerForwardObserverSchedulerConfig } from "./rayner-forward-observer-scheduler";

class FakeStore {
  rows = new Map<string, ResearchMarketBarRow[]>();
  events = new Map<string, ResearchEventRow>();
  nextId = 1;
  getResearchMarketBars = vi.fn(async (_userId: number, params: { symbol: string }) => this.rows.get(params.symbol) ?? []);
  getResearchEvents = vi.fn(async (userId: number, params: { category?: string; provider?: string; subjectKey?: string }) =>
    Array.from(this.events.values()).filter((row) => row.userId === userId &&
      (!params.category || row.category === params.category) && (!params.provider || row.provider === params.provider) &&
      (!params.subjectKey || row.subjectKey === params.subjectKey)));
  upsertResearchEvents = vi.fn(async (userId: number, rows: InsertResearchEvent[]) => {
    for (const row of rows) {
      const key = `${userId}|${row.category}|${row.provider}|${row.subjectKey}|${row.eventTime}`;
      const previous = this.events.get(key);
      this.events.set(key, { ...row, id: previous?.id ?? this.nextId++, userId,
        sourceId: row.sourceId ?? null, qualityFlagsJson: row.qualityFlagsJson ?? null });
    }
    return rows.length;
  });
}

function isoDay(date: Date): string { return date.toISOString().slice(0, 10); }
function buildSignalRows(symbol: string, count = 230): ResearchMarketBarRow[] {
  const start = new Date("2025-01-01T14:30:00.000Z");
  const closes: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const prior = closes.at(-1) ?? 100;
    closes.push(index < count - 10 ? prior + 0.5 : prior - 1);
  }
  return closes.map((close, index) => {
    const date = new Date(start.getTime() + index * 86_400_000);
    const timestamp = date.toISOString();
    return { id: index + 1, userId: 1, symbol, assetType: "stock", timeframe: "1Day", source: "yahoo",
      timestamp, open: close - 0.25, high: close + 1, low: close - 1, close, volume: 1_000_000,
      vwap: close, tradeCount: null, availableAt: timestamp, fetchedAt: `${isoDay(date)}T22:00:00.000Z`,
      qualityFlagsJson: JSON.stringify({ provider: "yahoo", adjustment: "all" }) };
  });
}

function observation(store: FakeStore, symbol: string, signalSession: string): RaynerForwardPayload {
  const row = Array.from(store.events.values()).find((event) => event.subjectKey === symbol && event.eventTime.startsWith(signalSession));
  if (!row) throw new Error(`Missing observation for ${symbol} ${signalSession}`);
  return JSON.parse(row.payloadJson) as RaynerForwardPayload;
}

describe("Rayner forward observer", () => {
  it("records an entry signal without a same-close fill or broker dependency", async () => {
    const store = new FakeStore();
    const spy = buildSignalRows("SPY");
    for (const symbol of ["SPY", "QQQ", "IWM"]) store.rows.set(symbol, symbol === "SPY" ? spy : buildSignalRows(symbol));
    const latestDay = isoDay(new Date(spy.at(-1)!.timestamp));
    const asOf = new Date(new Date(spy.at(-1)!.timestamp).getTime() + 86_400_000).toISOString();

    const report = await runRaynerForwardObserver(store as any, { userId: 1, asOfIso: asOf });
    const payload = observation(store, "SPY", latestDay);

    expect(report.errors).toEqual([]);
    expect(payload.state).toBe("entry_pending_next_open");
    expect(payload.entryFill).toBeNull();
    expect(payload.brokerOrderAllowed).toBe(false);
    expect(payload.configHash).toBe(RAYNER_FORWARD_CONFIG_HASH);
    expect(store.getResearchMarketBars).toHaveBeenCalledTimes(3);
  });

  it("fills a pending signal only at the following session open and is restart-idempotent", async () => {
    const store = new FakeStore();
    for (const symbol of ["SPY", "QQQ", "IWM"]) store.rows.set(symbol, buildSignalRows(symbol));
    const initial = store.rows.get("SPY")!;
    const signalDay = isoDay(new Date(initial.at(-1)!.timestamp));
    const firstAsOf = new Date(new Date(initial.at(-1)!.timestamp).getTime() + 86_400_000).toISOString();
    await runRaynerForwardObserver(store as any, { userId: 1, asOfIso: firstAsOf });
    await runRaynerForwardObserver(store as any, { userId: 1, asOfIso: firstAsOf });
    expect(observation(store, "SPY", signalDay).state).toBe("entry_pending_next_open");

    for (const symbol of ["SPY", "QQQ", "IWM"]) {
      const rows = store.rows.get(symbol)!;
      const prior = rows.at(-1)!;
      const timestamp = new Date(new Date(prior.timestamp).getTime() + 86_400_000).toISOString();
      rows.push({ ...prior, id: prior.id + 1, timestamp, open: 190, high: 192, low: 189, close: 191,
        availableAt: timestamp, fetchedAt: `${isoDay(new Date(timestamp))}T22:00:00.000Z` });
    }
    const secondAsOf = new Date(new Date(store.rows.get("SPY")!.at(-1)!.timestamp).getTime() + 86_400_000).toISOString();
    await runRaynerForwardObserver(store as any, { userId: 1, asOfIso: secondAsOf });
    const afterFirstRestart = store.events.size;
    await runRaynerForwardObserver(store as any, { userId: 1, asOfIso: secondAsOf });

    const payload = observation(store, "SPY", signalDay);
    expect(payload.entryFill?.session).toBe(isoDay(new Date(store.rows.get("SPY")!.at(-1)!.timestamp)));
    expect(payload.entryFill?.rawOpen).toBe(190);
    expect(payload.entryFill?.modeledPrice).toBe(190.19);
    expect(store.events.size).toBe(afterFirstRestart);
    expect(Array.from(store.events.values()).every((event) => event.category === RAYNER_FORWARD_CATEGORY &&
      event.provider === RAYNER_FORWARD_PROVIDER)).toBe(true);
  });

  it("records a missed entry without scheduling a retrospective fill", async () => {
    const store = new FakeStore();
    for (const symbol of ["SPY", "QQQ", "IWM"]) store.rows.set(symbol, buildSignalRows(symbol));
    const latest = store.rows.get("SPY")!.at(-1)!.timestamp;
    const asOf = new Date(Date.parse(latest) + 86_400_000).toISOString();
    await runRaynerForwardObserver(store as any, { userId: 1, asOfIso: asOf, allowNewEntry: false });
    const payload = observation(store, "SPY", latest.slice(0, 10));
    expect(payload.state).toBe("stale_data");
    expect(payload.signal.entryRuleMatched).toBe(true);
    expect(payload.signal.entryScheduled).toBe(false);
    expect(payload.data.staleReason).toBe("signal_observed_after_next_open");
    expect(payload.entryFill).toBeNull();
  });

  it("starts the enabled scheduler immediately and aligns daily cycles before the next open", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T16:00:00Z"));
    const scheduler = new RaynerForwardObserverScheduler(new FakeStore() as any,
      { enabled: true, userId: 1, intervalMinutes: 1440 });
    const run = vi.spyOn(scheduler, "runOnce").mockResolvedValue(scheduler.getState());
    try {
      scheduler.start(() => {});
      expect(run).toHaveBeenCalledTimes(1);
      expect(scheduler.getState().nextRunAt).toBe("2026-12-23T00:15:00.000Z");
      await vi.advanceTimersByTimeAsync(8 * 60 * 60 * 1000 + 15 * 60 * 1000);
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      scheduler.stop();
      vi.useRealTimers();
    }
  });

  it("is disabled by default", () => {
    expect(readRaynerForwardObserverSchedulerConfig({} as NodeJS.ProcessEnv)).toEqual({
      enabled: false, userId: 1, intervalMinutes: 1_440,
    });
  });
});
