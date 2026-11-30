import * as alpaca from "../alpaca-client";
import { storage } from "../storage";
import type { HistoricalBarCacheRow, InsertHistoricalBarCache, ResearchMarketBarRow } from "@shared/schema";
import type { HistoricalBar, HistoricalDataset } from "./types";
import { mapHistoricalBarsToResearchRows } from "../research/data-layer";
import { assessDailyBarContinuity } from "../research/daily-bar-integrity";
import { fetchYahooAdjustedDailyBars, mapYahooAdjustedDailyBars } from "../data/yahoo-market-bars";

function isCryptoSymbol(symbol: string): boolean {
  return symbol.includes("/");
}

function toIsoDate(date: Date): string {
  return date.toISOString();
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function addYears(date: Date, years: number): Date {
  return new Date(date.getFullYear() - years, date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
}

function mapCachedRows(rows: HistoricalBarCacheRow[]): HistoricalBar[] {
  return rows.map((row) => ({
    t: row.timestamp,
    o: Number(row.open),
    h: Number(row.high),
    l: Number(row.low),
    c: Number(row.close),
    v: Number(row.volume),
    n: 0,
    vw: Number(row.close),
  }));
}

function mapResearchRows(rows: ResearchMarketBarRow[]): HistoricalBar[] {
  return rows.map((row) => ({
    t: row.timestamp,
    o: Number(row.open),
    h: Number(row.high),
    l: Number(row.low),
    c: Number(row.close),
    v: Number(row.volume),
    n: row.tradeCount ?? 0,
    vw: row.vwap ?? Number(row.close),
  }));
}

function hasAdjustedProvenance(rows: ResearchMarketBarRow[]): boolean {
  return rows.length > 0 && rows.every((row) => {
    try {
      return JSON.parse(row.qualityFlagsJson ?? "{}").adjustment === "all";
    } catch {
      return false;
    }
  });
}

function completeDailyResearchRows(rows: ResearchMarketBarRow[], startIso: string, endIso: string): HistoricalBar[] | null {
  if (!hasAdjustedProvenance(rows)) return null;
  const bars = mapResearchRows(rows);
  return assessDailyBarContinuity(bars, startIso, endIso).isContinuous ? bars : null;
}

function mapBarsToCacheRows(
  bars: alpaca.StockBar[],
  params: { userId: number; symbol: string; assetType: "stock" | "crypto"; timeframe: string; fetchedAt: string },
): InsertHistoricalBarCache[] {
  return bars.map((bar) => ({
    userId: params.userId,
    symbol: params.symbol,
    assetType: params.assetType,
    timeframe: params.timeframe,
    timestamp: bar.t,
    open: bar.o,
    high: bar.h,
    low: bar.l,
    close: bar.c,
    volume: bar.v ?? 0,
    fetchedAt: params.fetchedAt,
  }));
}

async function fetchRangeFromAlpaca(
  userId: number,
  symbol: string,
  timeframe: string,
  startIso: string,
  endIso: string,
): Promise<alpaca.StockBar[]> {
  const assetType = isCryptoSymbol(symbol) ? "crypto" : "stock";
  const result = assetType === "crypto"
    ? await alpaca.getCryptoBarsRange([symbol], timeframe, startIso, endIso, userId)
    : await alpaca.getStockBarsRange([symbol], timeframe, startIso, endIso, userId);
  return result.get(symbol) ?? [];
}

async function getOrFetchRange(
  userId: number,
  symbol: string,
  timeframe: string,
  startIso: string,
  endIso: string,
  forceRefresh = false,
): Promise<HistoricalBar[]> {
  const assetType = isCryptoSymbol(symbol) ? "crypto" : "stock";
  if (timeframe === "1Day" && assetType === "stock") {
    const [alpacaRows, yahooRows] = await Promise.all([
      storage.getResearchMarketBars(userId, { symbol, timeframe, source: "alpaca", startIso, endIso }),
      storage.getResearchMarketBars(userId, { symbol, timeframe, source: "yahoo", startIso, endIso }),
    ]);
    if (!forceRefresh) {
      const alpacaBars = completeDailyResearchRows(alpacaRows, startIso, endIso);
      if (alpacaBars) return alpacaBars;
      const yahooBars = completeDailyResearchRows(yahooRows, startIso, endIso);
      if (yahooBars) return yahooBars;
    }
    const yahooBars = await fetchYahooAdjustedDailyBars({ symbol, start: startIso, end: endIso });
    const continuity = assessDailyBarContinuity(yahooBars, startIso, endIso);
    if (!continuity.isContinuous) {
      throw new Error(`No continuous adjusted daily bar source for ${symbol}; missing=${continuity.missingDays}, longGaps=${continuity.longGaps.length}.`);
    }
    await storage.upsertResearchMarketBars(userId, mapYahooAdjustedDailyBars(userId, symbol, yahooBars));
    return yahooBars;
  }

  const researchRows = await storage.getResearchMarketBars(userId, {
    symbol,
    timeframe,
    source: "alpaca",
    startIso,
    endIso,
  });
  if (!forceRefresh && researchRows.length > 0) {
    return mapResearchRows(researchRows);
  }

  const cached = await storage.getHistoricalBars(userId, symbol, timeframe, startIso, endIso);
  const hasCoverage =
    cached.length > 0 &&
    cached[0]!.timestamp <= startIso &&
    cached[cached.length - 1]!.timestamp >= endIso;
  if (!forceRefresh && hasCoverage) {
    return mapCachedRows(cached);
  }

  const fetchedAt = new Date().toISOString();
  const bars = await fetchRangeFromAlpaca(userId, symbol, timeframe, startIso, endIso);
  if (bars.length > 0) {
    const researchRowsToUpsert = mapHistoricalBarsToResearchRows({
      userId,
      symbol,
      assetType,
      timeframe,
      source: "alpaca",
      bars,
      fetchedAt,
    }).map((row) => ({
      ...row,
      qualityFlagsJson: JSON.stringify({
        provider: "alpaca",
        source: "alpaca",
        cacheOrigin: "backtest_historical_fetcher",
      }),
    }));
    await storage.upsertHistoricalBars(
      userId,
      mapBarsToCacheRows(bars, {
        userId,
        symbol,
        assetType,
        timeframe,
        fetchedAt,
      }),
    );
    await storage.upsertResearchMarketBars(userId, researchRowsToUpsert);
  }
  const refreshed = await storage.getHistoricalBars(userId, symbol, timeframe, startIso, endIso);
  return mapCachedRows(refreshed);
}

export async function fetchHistoricalDataset(
  symbol: string,
  userId: number,
  opts?: {
    dailyYears?: number;
    minuteDays?: number;
    intradayTimeframe?: "5Min" | "1Min";
    endDate?: string;
    forceRefresh?: boolean;
  },
): Promise<HistoricalDataset> {
  const endDate = opts?.endDate ? new Date(opts.endDate) : new Date();
  const dailyStartIso = toIsoDate(addYears(endDate, Math.max(1, opts?.dailyYears ?? 2)));
  const intradayStartIso = toIsoDate(addDays(endDate, -Math.max(1, opts?.minuteDays ?? 90)));
  const endIso = toIsoDate(endDate);
  const intradayTimeframe = opts?.intradayTimeframe ?? "5Min";
  const assetType = isCryptoSymbol(symbol) ? "crypto" : "stock";

  const [bars, intradayBars] = await Promise.all([
    getOrFetchRange(userId, symbol, "1Day", dailyStartIso, endIso, opts?.forceRefresh),
    getOrFetchRange(userId, symbol, intradayTimeframe, intradayStartIso, endIso, opts?.forceRefresh),
  ]);

  return {
    symbol,
    assetType,
    bars,
    intradayBars,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchHistoricalRange(
  symbol: string,
  userId: number,
  opts: {
    dailyStartIso: string;
    intradayStartIso: string;
    endIso: string;
    intradayTimeframe?: "5Min" | "1Min";
    forceRefresh?: boolean;
  },
): Promise<HistoricalDataset> {
  const intradayTimeframe = opts.intradayTimeframe ?? "5Min";
  const assetType = isCryptoSymbol(symbol) ? "crypto" : "stock";
  const [bars, intradayBars] = await Promise.all([
    getOrFetchRange(userId, symbol, "1Day", opts.dailyStartIso, opts.endIso, opts.forceRefresh),
    getOrFetchRange(userId, symbol, intradayTimeframe, opts.intradayStartIso, opts.endIso, opts.forceRefresh),
  ]);
  return {
    symbol,
    assetType,
    bars,
    intradayBars,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchDailyHistoricalRange(
  symbol: string,
  userId: number,
  opts: { startIso: string; endIso: string; forceRefresh?: boolean },
): Promise<HistoricalBar[]> {
  return getOrFetchRange(userId, symbol, "1Day", opts.startIso, opts.endIso, opts.forceRefresh);
}

export async function fetchStoredResearchBars(
  userId: number,
  symbol: string,
  timeframe: string,
  opts: { startIso: string; endIso: string; source?: "alpaca" | "polygon" | "yahoo" },
): Promise<HistoricalBar[]> {
  const rows = await storage.getResearchMarketBars(userId, {
    symbol,
    timeframe,
    source: opts.source,
    startIso: opts.startIso,
    endIso: opts.endIso,
  });
  return mapResearchRows(rows);
}

export async function fetchWatchlistHistory(
  symbols: string[],
  userId: number,
  forceRefresh = false,
  opts?: {
    dailyYears?: number;
    minuteDays?: number;
    intradayTimeframe?: "5Min" | "1Min";
    endDate?: string;
  },
): Promise<Map<string, HistoricalDataset>> {
  const entries = await Promise.all(
    symbols.map(async (symbol) => [
      symbol,
      await fetchHistoricalDataset(symbol, userId, {
        ...opts,
        forceRefresh,
      }),
    ] as const),
  );
  return new Map(entries);
}
