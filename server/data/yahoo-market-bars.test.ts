import { describe, expect, it } from "vitest";
import { fetchYahooAdjustedDailyBars, mapYahooAdjustedDailyBars } from "./yahoo-market-bars";

describe("Yahoo adjusted daily bars", () => {
  it("scales OHLC to Yahoo adjusted close and records adjustment provenance", async () => {
    const bars = await fetchYahooAdjustedDailyBars({
      symbol: "SPY",
      start: "2024-01-01",
      end: "2024-01-02",
      fetchImpl: async () => new Response(JSON.stringify({ chart: { result: [{
        timestamp: [1704153600],
        indicators: { quote: [{ open: [100], high: [110], low: [90], close: [100], volume: [10] }], adjclose: [{ adjclose: [95] }] },
      }] } }), { status: 200 }),
    });
    expect(bars[0]).toMatchObject({ o: 95, h: 104.5, l: 85.5, c: 95 });
    expect(JSON.parse(mapYahooAdjustedDailyBars(1, "SPY", bars)[0]!.qualityFlagsJson ?? "{}")).toMatchObject({ adjustment: "all", adjustedOhlc: true });
  });
});
