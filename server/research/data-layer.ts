import type { InsertResearchEvent, InsertResearchMarketBar, ResearchEventRow, ResearchMarketBarRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import type { HistoricalBar } from "../backtest/types";

export type ResearchBarSource = "alpaca" | "polygon" | "yahoo";
export type ResearchEventCategory =
  | "earnings"
  | "economic_event"
  | "market_calendar"
  | "corporate_action"
  | "macro_regime"
  | "news_sentiment"
  | "options_volatility"
  | "corporate_filing"
  | "fundamental_fact"
  | "macro_vintage"
  | "global_news"
  | "economic_release"
  | "positioning";
export type ResearchEventProvider =
  | "alpaca" | "alpha_vantage" | "fred" | "finnhub" | "fmp" | "polygon" | "manual"
  | "sec" | "alfred" | "gdelt" | "bls" | "bea" | "cftc";

export interface ResearchProviderConfig {
  alpacaEnabled: boolean;
  polygonEnabled: boolean;
  alphaVantageEnabled: boolean;
  fredEnabled: boolean;
  finnhubEnabled: boolean;
  fmpEnabled: boolean;
}

export interface ResearchProviderClient<T> {
  name: ResearchBarSource | ResearchEventProvider;
  enabled: boolean;
  fetch: () => Promise<T[]>;
}

export interface DataFreshnessReport {
  stale: boolean;
  newestTimestamp: string | null;
  maxAgeMinutes: number;
  ageMinutes: number | null;
  reason: string;
}

function envFlag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function hasEnv(name: string): boolean {
  return (process.env[name] ?? "").trim().length > 0;
}

export function getResearchProviderConfig(): ResearchProviderConfig {
  return {
    alpacaEnabled: envFlag(process.env.RESEARCH_ALPACA_ENABLED, true),
    polygonEnabled: envFlag(process.env.RESEARCH_POLYGON_ENABLED, false) && hasEnv("POLYGON_API_KEY"),
    alphaVantageEnabled:
      envFlag(process.env.RESEARCH_ALPHA_VANTAGE_ENABLED, false) && hasEnv("ALPHA_VANTAGE_API_KEY"),
    fredEnabled: envFlag(process.env.RESEARCH_FRED_ENABLED, false) && hasEnv("FRED_API_KEY"),
    finnhubEnabled: envFlag(process.env.RESEARCH_FINNHUB_ENABLED, false) && hasEnv("FINNHUB_API_KEY"),
    fmpEnabled: envFlag(process.env.RESEARCH_FMP_ENABLED, false) && hasEnv("FMP_API_KEY"),
  };
}

export async function fetchFromEnabledProvider<T>(
  clients: Array<ResearchProviderClient<T>>,
): Promise<{ provider: string | null; rows: T[]; attemptedProviders: string[] }> {
  const attemptedProviders: string[] = [];
  for (const client of clients) {
    if (!client.enabled) continue;
    attemptedProviders.push(client.name);
    const rows = await client.fetch();
    if (rows.length > 0) {
      return { provider: client.name, rows, attemptedProviders };
    }
  }
  return { provider: null, rows: [], attemptedProviders };
}

export function mapHistoricalBarsToResearchRows(params: {
  userId: number;
  symbol: string;
  assetType: "stock" | "crypto";
  timeframe: string;
  source: ResearchBarSource;
  bars: HistoricalBar[];
  fetchedAt: string;
  availabilityDelayMs?: number;
}): InsertResearchMarketBar[] {
  const availabilityDelayMs = Math.max(0, params.availabilityDelayMs ?? 0);
  return params.bars.map((bar) => {
    const availableAt = availabilityDelayMs === 0
      ? bar.t
      : new Date(new Date(bar.t).getTime() + availabilityDelayMs).toISOString();
    return {
      userId: params.userId,
      symbol: params.symbol,
      assetType: params.assetType,
      timeframe: params.timeframe,
      source: params.source,
      timestamp: bar.t,
      open: bar.o,
      high: bar.h,
      low: bar.l,
      close: bar.c,
      volume: bar.v,
      vwap: Number.isFinite(bar.vw) ? bar.vw : null,
      tradeCount: Number.isFinite(bar.n) ? bar.n : null,
      availableAt,
      fetchedAt: params.fetchedAt,
      qualityFlagsJson: null,
    };
  });
}

export async function upsertResearchBars(
  storage: Pick<IStorage, "upsertResearchMarketBars">,
  userId: number,
  rows: InsertResearchMarketBar[],
): Promise<number> {
  return storage.upsertResearchMarketBars(userId, rows);
}

export async function upsertResearchEvents(
  storage: Pick<IStorage, "upsertResearchEvents">,
  userId: number,
  rows: InsertResearchEvent[],
): Promise<number> {
  return storage.upsertResearchEvents(userId, rows);
}

export function detectStaleBars(
  bars: Array<Pick<ResearchMarketBarRow, "timestamp" | "availableAt">>,
  asOfIso: string,
  maxAgeMinutes: number,
): DataFreshnessReport {
  if (bars.length === 0) {
    return {
      stale: true,
      newestTimestamp: null,
      maxAgeMinutes,
      ageMinutes: null,
      reason: "No historical bars are available for the requested research window.",
    };
  }
  const newest = bars.reduce((best, row) => (row.timestamp > best.timestamp ? row : best), bars[0]!);
  const newestMs = new Date(newest.availableAt).getTime();
  const asOfMs = new Date(asOfIso).getTime();
  const ageMinutes = (asOfMs - newestMs) / 60_000;
  const stale = !Number.isFinite(ageMinutes) || ageMinutes > maxAgeMinutes;
  return {
    stale,
    newestTimestamp: newest.timestamp,
    maxAgeMinutes,
    ageMinutes: Number.isFinite(ageMinutes) ? round(ageMinutes, 2) : null,
    reason: stale
      ? `Newest bar was older than ${maxAgeMinutes} minutes as of ${asOfIso}.`
      : "Historical bars are fresh enough for research replay.",
  };
}

export function eventIsUsableAsOf(
  event: Pick<ResearchEventRow, "eventTime" | "availableAt" | "category">,
  decisionIso: string,
): boolean {
  return event.eventTime <= decisionIso && event.availableAt <= decisionIso;
}

export function buildResearchEvent(params: {
  userId: number;
  category: ResearchEventCategory;
  provider: ResearchEventProvider;
  subjectKey: string;
  eventTime: string;
  availableAt: string;
  fetchedAt: string;
  payload: unknown;
  sourceId?: string | null;
  qualityFlags?: string[] | null;
}): InsertResearchEvent {
  return {
    userId: params.userId,
    category: params.category,
    provider: params.provider,
    subjectKey: params.subjectKey,
    sourceId: params.sourceId ?? null,
    eventTime: params.eventTime,
    availableAt: params.availableAt,
    fetchedAt: params.fetchedAt,
    payloadJson: JSON.stringify(params.payload),
    qualityFlagsJson: params.qualityFlags ? JSON.stringify(params.qualityFlags) : null,
  };
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
