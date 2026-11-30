import { describe, expect, it } from "vitest";
import { mapVixBarsToResearchRows } from "./vix-feed";

describe("VIX feed mapping", () => {
  it("stores Yahoo VIX bars under the research symbol $VIX", () => {
    const rows = mapVixBarsToResearchRows(1, [{
      symbol: "VIX",
      timestamp: "2026-01-02T00:00:00.000Z",
      open: 15,
      high: 16,
      low: 14,
      close: 15.5,
      volume: 0,
    }], "2026-01-03T00:00:00.000Z");

    expect(rows[0]).toMatchObject({
      userId: 1,
      symbol: "$VIX",
      timeframe: "1Day",
      source: "yahoo",
      close: 15.5,
    });
  });
});
