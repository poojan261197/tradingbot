import type { InsertResearchMarketBar } from "@shared/schema";

export interface DailyVixBar {
  symbol: string;
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FetchVixDailyBarsOptions {
  symbol?: string;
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

function toNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function fetchYahooVixDailyBars(options: FetchVixDailyBarsOptions): Promise<DailyVixBar[]> {
  const yahooSymbol = options.symbol ?? "^VIX";
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}`);
  url.searchParams.set("period1", String(unixSeconds(options.start, "start")));
  url.searchParams.set("period2", String(unixSeconds(options.end, "end")));
  url.searchParams.set("interval", "1d");
  url.searchParams.set("events", "history");
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`Yahoo VIX request failed: ${response.status}`);
  const payload = await response.json() as {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
      error?: { description?: string } | null;
    };
  };
  const error = payload.chart?.error;
  if (error) throw new Error(error.description ?? "Yahoo VIX request failed.");
  const result = payload.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0] ?? {};
  const bars: DailyVixBar[] = [];
  for (let index = 0; index < timestamps.length; index += 1) {
    const open = toNumber(quote.open?.[index]);
    const high = toNumber(quote.high?.[index]);
    const low = toNumber(quote.low?.[index]);
    const close = toNumber(quote.close?.[index]);
    if (open == null || high == null || low == null || close == null) continue;
    bars.push({
      symbol: "VIX",
      timestamp: new Date(timestamps[index]! * 1000).toISOString(),
      open,
      high,
      low,
      close,
      volume: toNumber(quote.volume?.[index]) ?? 0,
    });
  }
  return bars;
}

export function mapVixBarsToResearchRows(
  userId: number,
  bars: DailyVixBar[],
  fetchedAt = new Date().toISOString(),
  symbolOverride = "$VIX",
): InsertResearchMarketBar[] {
  return bars.map((bar) => ({
    userId,
    symbol: symbolOverride,
    assetType: "stock",
    timeframe: "1Day",
    source: "yahoo",
    timestamp: bar.timestamp,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    vwap: null,
    tradeCount: null,
    availableAt: bar.timestamp,
    fetchedAt,
    qualityFlagsJson: JSON.stringify({
      provider: "yahoo",
      instrument: "volatility_index",
      noLookaheadAvailability: "daily_close_timestamp",
    }),
  }));
}
