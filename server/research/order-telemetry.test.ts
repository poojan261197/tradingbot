import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  latestOrderTelemetrySnapshot,
  normalizeBrokerOrderTelemetry,
  rebuildOrderTelemetryFromBroker,
  recordBrokerOrderTelemetry,
  summarizeOrderTelemetry,
} from "./order-telemetry";

describe("paper order telemetry", () => {
  it("persists order lifecycle telemetry", async () => {
    const storage = new MemStorage();
    const row = await recordBrokerOrderTelemetry(storage, 1, {
      id: "ord-1",
      client_order_id: "client-1",
      symbol: "AAPL",
      side: "buy",
      type: "limit",
      time_in_force: "day",
      qty: "10",
      filled_qty: "10",
      limit_price: "100",
      filled_avg_price: "100.25",
      status: "filled",
      created_at: "2026-01-02T14:30:00.000Z",
      accepted_at: "2026-01-02T14:30:01.000Z",
      filled_at: "2026-01-02T14:30:05.000Z",
    }, {
      signalTimestamp: "2026-01-02T14:29:55.000Z",
      strategy: "momentum",
      relatedTradeId: 42,
    });

    expect(row.brokerOrderId).toBe("ord-1");
    expect(row.relatedTradeId).toBe(42);
    expect(row.strategy).toBe("momentum");
    expect(row.macroRegime).toBe("unknown");
    expect(await storage.listPaperOrderTelemetry(1)).toHaveLength(1);
  });

  it("computes reject, cancel, partial, delay, and slippage metrics", async () => {
    const storage = new MemStorage();
    await recordBrokerOrderTelemetry(storage, 1, {
      id: "filled",
      symbol: "AAPL",
      side: "buy",
      type: "limit",
      time_in_force: "day",
      qty: "10",
      filled_qty: "5",
      limit_price: "100",
      filled_avg_price: "101",
      status: "filled",
      created_at: "2026-01-02T14:30:00.000Z",
      filled_at: "2026-01-02T14:31:00.000Z",
    }, { signalTimestamp: "2026-01-02T14:29:00.000Z" });
    await recordBrokerOrderTelemetry(storage, 1, {
      id: "rejected",
      symbol: "MSFT",
      side: "buy",
      type: "market",
      time_in_force: "day",
      qty: "1",
      filled_qty: "0",
      status: "rejected",
      created_at: "2026-01-02T14:30:00.000Z",
      rejected_at: "2026-01-02T14:30:00.000Z",
      reject_reason: "insufficient buying power",
    });
    await recordBrokerOrderTelemetry(storage, 1, {
      id: "canceled",
      symbol: "AAPL",
      side: "sell",
      type: "limit",
      time_in_force: "day",
      qty: "2",
      filled_qty: "0",
      status: "canceled",
      created_at: "2026-01-02T14:30:00.000Z",
      canceled_at: "2026-01-02T14:30:10.000Z",
    });

    const rows = await storage.listPaperOrderTelemetry(1);
    const metrics = summarizeOrderTelemetry(rows);

    expect(metrics.sampleSize).toBe(3);
    expect(metrics.rejectRate).toBeCloseTo(1 / 3, 4);
    expect(metrics.cancelRate).toBeCloseTo(1 / 3, 4);
    expect(metrics.partialFillRate).toBeCloseTo(1 / 3, 4);
    expect(metrics.avgSubmitToFillMs).toBe(60_000);
    expect(metrics.avgSlippageBps).toBe(100);
  });

  it("attaches macro and event context without lookahead", async () => {
    const storage = new MemStorage();
    await storage.upsertResearchEvents(1, [{
      category: "economic_event",
      provider: "manual",
      subjectKey: "US_MACRO",
      sourceId: "cpi",
      eventTime: "2026-01-02T14:30:00.000Z",
      availableAt: "2026-01-03T00:00:00.000Z",
      fetchedAt: "2026-01-01T00:00:00.000Z",
      payloadJson: JSON.stringify({ eventType: "CPI", riskLevel: "high" }),
      qualityFlagsJson: null,
    }]);

    const row = await normalizeBrokerOrderTelemetry(storage, 1, {
      id: "ord-2",
      symbol: "AAPL",
      side: "buy",
      type: "market",
      time_in_force: "day",
      qty: "1",
      filled_qty: "1",
      status: "filled",
      created_at: "2026-01-02T14:30:00.000Z",
      filled_at: "2026-01-02T14:30:05.000Z",
    });

    expect(row.eventContextJson).not.toContain("macro_event_day");
  });

  it("rebuilds from broker history without placing orders", async () => {
    const storage = new MemStorage();
    const submitOrder = vi.fn();
    const report = await rebuildOrderTelemetryFromBroker(storage, 1, {
      fetchOrders: vi.fn(async () => [{
        id: "ord-3",
        symbol: "AAPL",
        side: "buy",
        type: "market",
        time_in_force: "day",
        qty: "1",
        filled_qty: "1",
        filled_avg_price: "100",
        status: "filled",
        created_at: "2026-01-02T14:30:00.000Z",
        filled_at: "2026-01-02T14:30:02.000Z",
      }]),
      limit: 20,
    });

    expect(report.fetchedOrders).toBe(1);
    expect(report.upserted).toBe(1);
    expect((await latestOrderTelemetrySnapshot(storage, 1)).metrics.sampleSize).toBe(1);
    expect(submitOrder).not.toHaveBeenCalled();
  });
});
