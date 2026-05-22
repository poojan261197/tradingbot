import type { InsertResearchMarketBar } from "@shared/schema";
import type { IStorage } from "../storage-types";
import * as alpaca from "../alpaca-client";
import {
  getResearchProviderConfig,
  mapHistoricalBarsToResearchRows,
  type ResearchBarSource,
} from "./data-layer";

export const RESEARCH_BAR_TIMEFRAMES = ["1Min", "5Min", "15Min", "1Day"] as const;
export type ResearchBarTimeframe = (typeof RESEARCH_BAR_TIMEFRAMES)[number];

export interface BackfillBarsInput {
  userId: number;
  symbols: string[];
  timeframe: string;
  start: string;
  end: string;
  source?: ResearchBarSource;
  failFast?: boolean;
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

function normalizeTimeframe(timeframe: string): ResearchBarTimeframe {
  const normalized = timeframe.trim();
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

export async function backfillAlpacaResearchBars(
  storage: Pick<IStorage, "upsertResearchMarketBars">,
  input: BackfillBarsInput,
  client: AlpacaResearchBarClient = defaultAlpacaClient,
): Promise<BackfillBarsReport> {
  const source = input.source ?? "alpaca";
  if (source !== "alpaca") {
    throw new ResearchBackfillError(`Unsupported research bar source: ${source}`);
  }
  if (!getResearchProviderConfig().alpacaEnabled) {
    throw new ResearchBackfillError("Alpaca research data provider is disabled by RESEARCH_ALPACA_ENABLED.", 400);
  }
  if (!Number.isInteger(input.userId) || input.userId <= 0) {
    throw new ResearchBackfillError("userId must be a positive integer.");
  }

  const timeframe = normalizeTimeframe(input.timeframe);
  const symbols = normalizeSymbols(input.symbols);
  if (symbols.length === 0) {
    throw new ResearchBackfillError("At least one symbol is required.");
  }
  const startIso = normalizeDateInput(input.start, "start");
  const endIso = normalizeDateInput(input.end, "end");
  if (new Date(startIso).getTime() >= new Date(endIso).getTime()) {
    throw new ResearchBackfillError("Start date must be before end date.");
  }

  await client.ensureCredentials(input.userId);

  const generatedAt = new Date().toISOString();
  const succeeded: BackfillBarsSymbolResult[] = [];
  const failed: BackfillBarsFailure[] = [];

  for (const symbol of symbols) {
    const assetType = assetTypeForSymbol(symbol);
    try {
      const barsBySymbol = assetType === "crypto"
        ? await client.getCryptoBarsRange([symbol], timeframe, startIso, endIso, input.userId)
        : await client.getStockBarsRange([symbol], timeframe, startIso, endIso, input.userId);
      const bars = barsBySymbol.get(symbol) ?? [];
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
          fetchedAt: generatedAt,
          stockFeed: assetType === "stock" ? process.env.ALPACA_STOCK_STREAM_FEED?.trim() || "iex" : undefined,
        },
      );
      const upserted = rows.length > 0
        ? await storage.upsertResearchMarketBars(input.userId, rows)
        : 0;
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
