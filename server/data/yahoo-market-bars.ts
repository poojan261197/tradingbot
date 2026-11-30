import type { HistoricalBar } from "../backtest/types";
import type { InsertResearchMarketBar } from "@shared/schema";

export interface FetchYahooDailyBarsOptions {
  symbol: string;
  start: string;
  end: string;
  fetchImpl?: typeof fetch;
}

function unixSeconds(dateLike: string, boundary: "start" | "end"): number {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(dateLike)
    ? `${dateLike}${boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z"}`
    : dateLike;
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) throw new Error(`Invalid ${boundary} date: ${dateLike}`);
  return Math.floor(ms / 1000);
}

function finite(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Yahoo exposes adjusted closes; scale OHLC consistently so research uses an adjusted series. */
export async function fetchYahooAdjustedDailyBars(options: FetchYahooDailyBarsOptions): Promise<HistoricalBar[]> {
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(options.symbol)}`);
  url.searchParams.set("period1", String(unixSeconds(options.start, "start")));
  url.searchParams.set("period2", String(unixSeconds(options.end, "end")));
  url.searchParams.set("interval", "1d");
  url.searchParams.set("events", "history");
  const response = await (options.fetchImpl ?? fetch)(url);
  if (!response.ok) throw new Error(`Yahoo daily request failed for ${options.symbol}: ${response.status}`);
  const payload = await response.json() as any;
  const result = payload.chart?.result?.[0];
  if (payload.chart?.error) throw new Error(payload.chart.error.description ?? `Yahoo daily request failed for ${options.symbol}.`);
  const quote = result?.indicators?.quote?.[0] ?? {};
  const adjusted = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
  const timestamps: number[] = result?.timestamp ?? [];
  const bars: HistoricalBar[] = [];
  for (let index = 0; index < timestamps.length; index += 1) {
    const rawClose = finite(quote.close?.[index]);
    const adjustedClose = finite(adjusted[index]);
    const open = finite(quote.open?.[index]);
    const high = finite(quote.high?.[index]);
    const low = finite(quote.low?.[index]);
    if (rawClose == null || adjustedClose == null || rawClose <= 0 || open == null || high == null || low == null) continue;
    const factor = adjustedClose / rawClose;
    bars.push({
      t: new Date(timestamps[index]! * 1000).toISOString(),
      o: open * factor,
      h: high * factor,
      l: low * factor,
      c: adjustedClose,
      v: finite(quote.volume?.[index]) ?? 0,
      n: 0,
      vw: adjustedClose,
    });
  }
  return bars;
}

export function mapYahooAdjustedDailyBars(
  userId: number,
  symbol: string,
  bars: HistoricalBar[],
  fetchedAt = new Date().toISOString(),
): InsertResearchMarketBar[] {
  return bars.map((bar) => ({
    userId,
    symbol,
    assetType: "stock",
    timeframe: "1Day",
    source: "yahoo",
    timestamp: bar.t,
    open: bar.o,
    high: bar.h,
    low: bar.l,
    close: bar.c,
    volume: bar.v,
    vwap: null,
    tradeCount: null,
    availableAt: bar.t,
    fetchedAt,
    qualityFlagsJson: JSON.stringify({ provider: "yahoo", adjustment: "all", adjustedOhlc: true, noLookaheadAvailability: "daily_close_timestamp" }),
  }));
}
