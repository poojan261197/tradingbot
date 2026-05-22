import { describe, expect, it } from "vitest";
import { buildPaperValidationReport } from "./paper-validation";

describe("paper trading validation", () => {
  it("compares expected replay entries against paper fills and flags execution drift", () => {
    const report = buildPaperValidationReport({
      expected: [
        {
          signalId: "sig-1",
          symbol: "AAPL",
          strategy: "momentum",
          expectedEntryTime: "2026-01-01T14:30:00.000Z",
          expectedEntryPrice: 100,
          expectedQuantity: 10,
          expectedNetPnL: 100,
        },
        {
          signalId: "sig-2",
          symbol: "MSFT",
          strategy: "momentum",
          expectedEntryTime: "2026-01-01T15:00:00.000Z",
          expectedEntryPrice: 200,
          expectedQuantity: 5,
          expectedNetPnL: 50,
        },
      ],
      observed: [
        {
          signalId: "sig-1",
          symbol: "AAPL",
          orderStatus: "filled",
          actualFillTime: "2026-01-01T14:30:01.000Z",
          actualFillPrice: 101,
          actualQuantity: 10,
          actualNetPnL: 80,
        },
        {
          signalId: "sig-2",
          symbol: "MSFT",
          orderStatus: "rejected",
          rejectionReason: "buying power",
          reconciliationDivergence: "broker missing position",
          liveDataGap: "no quote for 90s",
          actualNetPnL: 0,
        },
      ],
      maxAllowedDriftPct: 0.1,
      generatedAt: "2026-01-02T00:00:00.000Z",
    });

    expect(report.rows[0]!.slippagePct).toBe(0.01);
    expect(report.summary.rejectedOrders).toBe(1);
    expect(report.summary.reconciliationDivergences).toBe(1);
    expect(report.summary.liveDataGaps).toBe(1);
    expect(report.decision).toContain("Do not promote because");
  });
});
