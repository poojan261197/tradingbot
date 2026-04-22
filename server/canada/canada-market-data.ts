import {
  getCanadaConfig,
  providerSymbolForCanadaSymbol,
  type CanadaMarketDataProvider,
} from "./canada-config";
import {
  buildCanadaPriceSnapshot,
  type CanadaBar,
  type CanadaPriceSnapshot,
} from "./canada-indicators";
import {
  fetchJsonWithTimeout,
  getCachedJson,
  isCacheFresh,
  setCachedJson,
} from "../data/external-data-cache";

type AlphaVantageDailyResponse = {
  "Time Series (Daily)"?: Record<string, {
    "1. open": string;
    "2. high": string;
    "3. low": string;
    "4. close": string;
    "5. volume": string;
  }>;
  "Error Message"?: string;
  Note?: string;
  Information?: string;
};

type FmpHistoricalRow = {
  date?: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
};

interface CachedCanadaBarsPayload {
  symbol: string;
  providerSymbol: string;
  provider: CanadaMarketDataProvider;
  bars: CanadaBar[];
}

export interface CanadaSnapshotResult {
  snapshot: CanadaPriceSnapshot | null;
  fromCache: boolean;
  providerConfigured: boolean;
  warning?: string;
}

function parseNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function alphaVantageApiKey(): string {
  return process.env.ALPHA_VANTAGE_API_KEY?.trim() ?? "";
}

function fmpApiKey(): string {
  return process.env.FMP_API_KEY?.trim() ?? "";
}

function providerConfigured(provider: CanadaMarketDataProvider): boolean {
  return provider === "fmp" ? fmpApiKey().length > 0 : alphaVantageApiKey().length > 0;
}

async function fetchAlphaVantageDailyBars(providerSymbol: string): Promise<CanadaBar[]> {
  const key = alphaVantageApiKey();
  if (!key) throw new Error("missing_alpha_vantage_api_key");
  const url = new URL("https://www.alphavantage.co/query");
  url.searchParams.set("function", "TIME_SERIES_DAILY");
  url.searchParams.set("symbol", providerSymbol);
  url.searchParams.set("outputsize", "compact");
  url.searchParams.set("apikey", key);
  const payload = await fetchJsonWithTimeout<AlphaVantageDailyResponse>(url.toString(), { timeoutMs: 20_000 });
  if (payload["Error Message"]) throw new Error(payload["Error Message"]);
  if (payload.Note) throw new Error(`alpha_vantage_rate_limited: ${payload.Note}`);
  if (payload.Information) throw new Error(`alpha_vantage_info: ${payload.Information}`);
  const series = payload["Time Series (Daily)"];
  if (!series) throw new Error(`alpha_vantage_no_daily_series:${providerSymbol}`);
  return Object.entries(series)
    .map(([date, row]) => ({
      date,
      open: parseNumber(row["1. open"]),
      high: parseNumber(row["2. high"]),
      low: parseNumber(row["3. low"]),
      close: parseNumber(row["4. close"]),
      volume: parseNumber(row["5. volume"]),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchFmpDailyBars(providerSymbol: string): Promise<CanadaBar[]> {
  const key = fmpApiKey();
  if (!key) throw new Error("missing_fmp_api_key");
  const url = new URL("https://financialmodelingprep.com/stable/historical-price-eod/full");
  url.searchParams.set("symbol", providerSymbol);
  url.searchParams.set("apikey", key);
  const payload = await fetchJsonWithTimeout<unknown>(url.toString(), { timeoutMs: 20_000 });
  const rows = Array.isArray(payload)
    ? payload as FmpHistoricalRow[]
    : Array.isArray((payload as { historical?: unknown[] })?.historical)
      ? (payload as { historical: FmpHistoricalRow[] }).historical
      : [];
  if (rows.length === 0) throw new Error(`fmp_no_daily_series:${providerSymbol}`);
  return rows
    .map((row) => ({
      date: String(row.date ?? ""),
      open: parseNumber(row.open),
      high: parseNumber(row.high),
      low: parseNumber(row.low),
      close: parseNumber(row.close),
      volume: parseNumber(row.volume),
    }))
    .filter((row) => row.date.length > 0 && row.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-100);
}

async function fetchProviderBars(provider: CanadaMarketDataProvider, providerSymbol: string): Promise<CanadaBar[]> {
  if (provider === "fmp") return fetchFmpDailyBars(providerSymbol);
  return fetchAlphaVantageDailyBars(providerSymbol);
}

export async function getCanadaDailySnapshot(
  userId: number,
  symbol: string,
  params: { forceRefresh?: boolean } = {},
): Promise<CanadaSnapshotResult> {
  const config = getCanadaConfig();
  const provider = config.provider;
  const providerSymbol = providerSymbolForCanadaSymbol(symbol, provider, config.symbolOverrides);
  const subjectKey = `${symbol}:${providerSymbol}`;
  const cached = await getCachedJson<CachedCanadaBarsPayload>({
    userId,
    kind: "canada_bars",
    provider,
    subjectKey,
  });

  if (!params.forceRefresh && cached && isCacheFresh(cached.expiresAt)) {
    return {
      snapshot: buildCanadaPriceSnapshot({
        symbol,
        providerSymbol,
        provider,
        bars: cached.data.bars,
        fetchedAt: cached.fetchedAt,
      }),
      fromCache: true,
      providerConfigured: providerConfigured(provider),
    };
  }

  if (!providerConfigured(provider)) {
    const staleSnapshot = cached
      ? buildCanadaPriceSnapshot({
        symbol,
        providerSymbol,
        provider,
        bars: cached.data.bars,
        fetchedAt: cached.fetchedAt,
      })
      : null;
    return {
      snapshot: staleSnapshot,
      fromCache: Boolean(cached),
      providerConfigured: false,
      warning:
        provider === "fmp"
          ? "FMP_API_KEY is missing"
          : "ALPHA_VANTAGE_API_KEY is missing",
    };
  }

  try {
    const bars = await fetchProviderBars(provider, providerSymbol);
    const payload: CachedCanadaBarsPayload = {
      symbol,
      providerSymbol,
      provider,
      bars: bars.slice(-100),
    };
    await setCachedJson({
      userId,
      kind: "canada_bars",
      provider,
      subjectKey,
      payload,
      ttlMs: config.dataTtlHours * 60 * 60_000,
      sourceVersion: "canada-daily-v1",
    });
    return {
      snapshot: buildCanadaPriceSnapshot({
        symbol,
        providerSymbol,
        provider,
        bars: payload.bars,
      }),
      fromCache: false,
      providerConfigured: true,
    };
  } catch (error) {
    const staleSnapshot = cached
      ? buildCanadaPriceSnapshot({
        symbol,
        providerSymbol,
        provider,
        bars: cached.data.bars,
        fetchedAt: cached.fetchedAt,
      })
      : null;
    return {
      snapshot: staleSnapshot,
      fromCache: Boolean(cached),
      providerConfigured: true,
      warning: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function getCachedCanadaDailySnapshot(
  userId: number,
  symbol: string,
): Promise<CanadaSnapshotResult> {
  const config = getCanadaConfig();
  const provider = config.provider;
  const providerSymbol = providerSymbolForCanadaSymbol(symbol, provider, config.symbolOverrides);
  const subjectKey = `${symbol}:${providerSymbol}`;
  const cached = await getCachedJson<CachedCanadaBarsPayload>({
    userId,
    kind: "canada_bars",
    provider,
    subjectKey,
  });
  if (!cached) {
    return {
      snapshot: null,
      fromCache: false,
      providerConfigured: providerConfigured(provider),
      warning: "no_cached_canada_bars",
    };
  }
  return {
    snapshot: buildCanadaPriceSnapshot({
      symbol,
      providerSymbol,
      provider,
      bars: cached.data.bars,
      fetchedAt: cached.fetchedAt,
    }),
    fromCache: true,
    providerConfigured: providerConfigured(provider),
    warning: isCacheFresh(cached.expiresAt) ? undefined : "cached_canada_bars_stale",
  };
}

export function isCanadaProviderConfigured(): boolean {
  return providerConfigured(getCanadaConfig().provider);
}
