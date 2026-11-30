import type { InsertResearchMarketBar } from "@shared/schema";
import type { IStorage } from "../storage-types";
import * as alpaca from "../alpaca-client";
import {
  getResearchProviderConfig,
  mapHistoricalBarsToResearchRows,
  type ResearchBarSource,
} from "./data-layer";
import { fetchYahooAdjustedDailyBars, mapYahooAdjustedDailyBars } from "../data/yahoo-market-bars";
import { assessDailyBarContinuity } from "./daily-bar-integrity";

export const RESEARCH_BAR_TIMEFRAMES = ["1Min", "5Min", "15Min", "30Min", "1Day"] as const;
export type ResearchBarTimeframe = (typeof RESEARCH_BAR_TIMEFRAMES)[number];

export interface BackfillBarsInput {
  userId: number;
  symbols: string[];
  timeframe: string;
  start: string;
  end: string;
  source?: ResearchBarSource;
  failFast?: boolean;
  logger?: (message: string) => void;
}

export interface BackfillBarsSymbolResult {
  symbol: string;
  assetType: "stock" | "crypto";
  fetched: number;
  upserted: number;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
}

export interface BackfillBarsFailure {
  symbol: string;
  error: string;
}

export interface BackfillBarsReport {
  source: ResearchBarSource;
  timeframe: ResearchBarTimeframe;
  startIso: string;
  endIso: string;
  requestedSymbols: string[];
  totalFetched: number;
  totalUpserted: number;
  succeeded: BackfillBarsSymbolResult[];
  failed: BackfillBarsFailure[];
  generatedAt: string;
}

export interface AlpacaResearchBarClient {
  ensureCredentials(userId: number): Promise<void>;
  getStockBarsRange(
    symbols: string[],
    timeframe: string,
    start: string,
    end: string,
    userId?: number,
    options?: alpaca.StockBarsRangeOptions,
  ): Promise<Map<string, alpaca.StockBar[]>>;
  getCryptoBarsRange(
    symbols: string[],
    timeframe: string,
    start: string,
    end: string,
    userId?: number,
  ): Promise<Map<string, alpaca.StockBar[]>>;
}

export class ResearchBackfillError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "ResearchBackfillError";
  }
}

const defaultAlpacaClient: AlpacaResearchBarClient = {
  async ensureCredentials(userId: number) {
    await alpaca.getAlpacaCredentialsForUserOrThrow(userId);
  },
  getStockBarsRange: alpaca.getStockBarsRange,
  getCryptoBarsRange: alpaca.getCryptoBarsRange,
};

function normalizeDateInput(value: string, boundary: "start" | "end"): string {
  const trimmed = value.trim();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}${boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z"}`
    : trimmed;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new ResearchBackfillError(`Invalid ${boundary} date: ${value}`);
  }
  return date.toISOString();
}

export function normalizeResearchBarTimeframeInput(timeframe: string): ResearchBarTimeframe {
  const compact = timeframe.trim().replace(/\s+/g, "").toLowerCase();
  const aliases: Record<string, ResearchBarTimeframe> = {
    "1m": "1Min",
    "1min": "1Min",
    "1minute": "1Min",
    "5m": "5Min",
    "5min": "5Min",
    "5minute": "5Min",
    "15m": "15Min",
    "15min": "15Min",
    "15minute": "15Min",
    "30m": "30Min",
    "30min": "30Min",
    "30minute": "30Min",
    "1d": "1Day",
    "1day": "1Day",
    "daily": "1Day",
  };
  const normalized = aliases[compact] ?? timeframe.trim();
  if ((RESEARCH_BAR_TIMEFRAMES as readonly string[]).includes(normalized)) {
    return normalized as ResearchBarTimeframe;
  }
  throw new ResearchBackfillError(
    `Invalid timeframe ${timeframe}. Supported timeframes: ${RESEARCH_BAR_TIMEFRAMES.join(", ")}.`,
  );
}

function normalizeSymbol(symbol: string): string {
  const normalized = symbol.trim().toUpperCase().replace(/\s+/g, "");
  if (normalized.includes("/")) {
    if (/^[A-Z0-9.]+\/[A-Z0-9.]+$/.test(normalized)) return normalized;
    throw new ResearchBackfillError(`Invalid crypto symbol: ${symbol}`);
  }
  if (/^[A-Z][A-Z0-9.]{0,9}$/.test(normalized)) return normalized;
  throw new ResearchBackfillError(`Invalid stock symbol: ${symbol}`);
}

function normalizeSymbols(symbols: string[]): string[] {
  const normalized = symbols.map(normalizeSymbol);
  return Array.from(new Set(normalized));
}

function assetTypeForSymbol(symbol: string): "stock" | "crypto" {
  return symbol.includes("/") ? "crypto" : "stock";
}

function addSourceMetadata(rows: InsertResearchMarketBar[], metadata: Record<string, unknown>): InsertResearchMarketBar[] {
  return rows.map((row) => ({
    ...row,
    qualityFlagsJson: JSON.stringify({
      provider: "alpaca",
      source: "alpaca",
      ...metadata,
    }),
  }));
}

function summarizeSymbol(
  symbol: string,
  assetType: "stock" | "crypto",
  fetched: number,
  upserted: number,
  bars: alpaca.StockBar[],
): BackfillBarsSymbolResult {
  return {
    symbol,
    assetType,
    fetched,
    upserted,
    firstTimestamp: bars[0]?.t ?? null,
    lastTimestamp: bars[bars.length - 1]?.t ?? null,
  };
}

function dailyContinuityError(symbol: string, bars: alpaca.StockBar[], startIso: string, endIso: string): string | null {
  const report = assessDailyBarContinuity(bars, startIso, endIso);
  if (report.isContinuous) return null;
  const missingMonths = report.missingByMonth.filter((month) => month.missing > 3);
  const monthly = missingMonths.slice(0, 6)
    .map((month) => `${month.month}:${month.missing}`)
    .join(", ");
  const gaps = report.longGaps.map((gap) => `${gap.start}..${gap.end}`).join(", ");
  return `Daily continuity check failed for ${symbol}: observed=${report.observedDays}, expectedWeekdays=${report.expectedWeekdays}, missingMonths=${missingMonths.length}${monthly ? ` (${monthly}${missingMonths.length > 6 ? ", ..." : ""})` : ""}, longGaps=${gaps || "none"}.`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorStatusCode(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  for (const value of [candidate.status, candidate.statusCode, candidate.code]) {
    const parsed = Number(value);
    if (Number.isInteger(parsed)) return parsed;
  }
  return null;
}

function isRateLimitError(error: unknown): boolean {
  const status = errorStatusCode(error);
  if (status === 429) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /(^|\D)429(\D|$)|rate limit|too many requests/i.test(message);
}

async function withRateLimitBackoff<T>(
  action: () => Promise<T>,
  label: string,
  logger: ((message: string) => void) | undefined,
): Promise<T> {
  const maxAttempts = 6;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (!isRateLimitError(error) || attempt === maxAttempts) throw error;
      const delayMs = Math.min(60_000, 2_000 * 2 ** (attempt - 1));
      logger?.(`Alpaca rate limit hit while backfilling ${label}; retrying in ${Math.round(delayMs / 1000)}s`);
      await sleep(delayMs);
    }
  }
  throw new Error(`Unreachable retry state for ${label}`);
}

function latestTimestamp(rows: Array<{ timestamp: string }>): string | null {
  let latest: string | null = null;
  for (const row of rows) {
    if (latest == null || row.timestamp > latest) latest = row.timestamp;
  }
  return latest;
}

function earliestTimestamp(rows: Array<{ timestamp: string }>): string | null {
  let earliest: string | null = null;
  for (const row of rows) {
    if (earliest == null || row.timestamp < earliest) earliest = row.timestamp;
  }
  return earliest;
}

function nextIsoAfter(timestamp: string): string {
  const ms = new Date(timestamp).getTime();
  if (!Number.isFinite(ms)) return timestamp;
  return new Date(ms + 1).toISOString();
}

function filterBarsToRequestedWindow<T extends alpaca.StockBar>(bars: T[], startIso: string, endIso: string): T[] {
  return bars.filter((bar) => bar.t >= startIso && bar.t <= endIso);
}

function existingRowsCoverStartDate(earliest: string | null, startIso: string): boolean {
  return earliest != null && earliest.slice(0, 10) <= startIso.slice(0, 10);
}

export async function backfillAlpacaResearchBars(
  storage: Pick<IStorage, "upsertResearchMarketBars" | "getResearchMarketBars">,
  input: BackfillBarsInput,
  client: AlpacaResearchBarClient = defaultAlpacaClient,
): Promise<BackfillBarsReport> {
  const source = input.source ?? "alpaca";
  if (source !== "alpaca" && source !== "yahoo") {
    throw new ResearchBackfillError(`Unsupported research bar source: ${source}`);
  }
  if (source === "alpaca" && !getResearchProviderConfig().alpacaEnabled) {
    throw new ResearchBackfillError("Alpaca research data provider is disabled by RESEARCH_ALPACA_ENABLED.", 400);
  }
  if (!Number.isInteger(input.userId) || input.userId <= 0) {
    throw new ResearchBackfillError("userId must be a positive integer.");
  }

  const timeframe = normalizeResearchBarTimeframeInput(input.timeframe);
  const symbols = normalizeSymbols(input.symbols);
  if (symbols.length === 0) {
    throw new ResearchBackfillError("At least one symbol is required.");
  }
  const startIso = normalizeDateInput(input.start, "start");
  const endIso = normalizeDateInput(input.end, "end");
  if (new Date(startIso).getTime() >= new Date(endIso).getTime()) {
    throw new ResearchBackfillError("Start date must be before end date.");
  }

  if (source === "alpaca") await client.ensureCredentials(input.userId);

  const generatedAt = new Date().toISOString();
  const succeeded: BackfillBarsSymbolResult[] = [];
  const failed: BackfillBarsFailure[] = [];

  for (const symbol of symbols) {
    const assetType = assetTypeForSymbol(symbol);
    try {
      if (source === "yahoo") {
        if (timeframe !== "1Day" || assetType !== "stock") {
          throw new ResearchBackfillError("Yahoo research backfill supports stock 1Day bars only.");
        }
        const bars = await fetchYahooAdjustedDailyBars({ symbol, start: startIso, end: endIso });
        const continuityError = dailyContinuityError(symbol, bars, startIso, endIso);
        if (continuityError) throw new ResearchBackfillError(continuityError, 502);
        const rows = mapYahooAdjustedDailyBars(input.userId, symbol, bars, generatedAt);
        const upserted = rows.length > 0 ? await storage.upsertResearchMarketBars(input.userId, rows) : 0;
        input.logger?.(`Backfilled ${symbol} ${timeframe.toLowerCase()} from yahoo: ${bars.length} bars`);
        succeeded.push(summarizeSymbol(symbol, assetType, bars.length, upserted, bars));
        continue;
      }
      const existingRows = await storage.getResearchMarketBars(input.userId, {
        symbol,
        timeframe,
        source,
        startIso,
        endIso,
      });
      const latestExisting = latestTimestamp(existingRows);
      const earliestExisting = earliestTimestamp(existingRows);
      // Daily requests are deliberately replayed across the whole window. An append-only
      // resume skips internal holes when rows exist on both sides of the missing interval.
      const fetchStartIso = timeframe === "1Day"
        ? startIso
        : existingRowsCoverStartDate(earliestExisting, startIso) && latestExisting != null
        ? nextIsoAfter(latestExisting)
        : startIso;
      const barsBySymbol = fetchStartIso >= endIso
        ? new Map<string, alpaca.StockBar[]>([[symbol, []]])
        : await withRateLimitBackoff(
            () => assetType === "crypto"
              ? client.getCryptoBarsRange([symbol], timeframe, fetchStartIso, endIso, input.userId)
              : client.getStockBarsRange([symbol], timeframe, fetchStartIso, endIso, input.userId, {
                feed: process.env.ALPACA_RESEARCH_STOCK_FEED?.trim() || "sip",
                adjustment: "all",
              }),
            `${symbol} ${timeframe}`,
            input.logger,
          );
      const bars = filterBarsToRequestedWindow(barsBySymbol.get(symbol) ?? [], fetchStartIso, endIso);
      if (timeframe === "1Day") {
        const continuityError = dailyContinuityError(symbol, bars, startIso, endIso);
        if (continuityError) throw new ResearchBackfillError(continuityError, 502);
      }
      const rows = addSourceMetadata(
        mapHistoricalBarsToResearchRows({
          userId: input.userId,
          symbol,
          assetType,
          timeframe,
          source,
          bars,
          fetchedAt: generatedAt,
        }),
        {
          assetType,
          timeframe,
          requestedStart: startIso,
          requestedEnd: endIso,
          resumedFrom: fetchStartIso,
          existingRows: existingRows.length,
          earliestExisting,
          latestExisting,
          fetchedAt: generatedAt,
          stockFeed: assetType === "stock" ? process.env.ALPACA_RESEARCH_STOCK_FEED?.trim() || "sip" : undefined,
          adjustment: assetType === "stock" ? "all" : undefined,
        },
      );
      const upserted = rows.length > 0
        ? await storage.upsertResearchMarketBars(input.userId, rows)
        : 0;
      input.logger?.(`Backfilled ${symbol} ${timeframe.toLowerCase()}: ${bars.length} bars`);
      succeeded.push(summarizeSymbol(symbol, assetType, bars.length, upserted, bars));
    } catch (error) {
      const failure = {
        symbol,
        error: error instanceof Error ? error.message : String(error),
      };
      failed.push(failure);
      if (input.failFast) {
        throw new ResearchBackfillError(`Failed to backfill ${symbol}: ${failure.error}`, 502);
      }
    }
  }

  return {
    source,
    timeframe,
    startIso,
    endIso,
    requestedSymbols: symbols,
    totalFetched: succeeded.reduce((sum, result) => sum + result.fetched, 0),
    totalUpserted: succeeded.reduce((sum, result) => sum + result.upserted, 0),
    succeeded,
    failed,
    generatedAt,
  };
}
