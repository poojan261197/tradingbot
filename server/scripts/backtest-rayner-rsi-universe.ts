/**
 * Broad-universe test for Rayner Teo's RSI pullback claim.
 *
 * Strategy rule variants:
 * 1. market_filter_only:
 *    - SPY close above SPY SMA(200)
 *    - Symbol RSI(10) closes below 30; buy next trading day's open
 * 2. market_and_symbol_trend:
 *    - SPY close above SPY SMA(200)
 *    - Symbol close above symbol SMA(200)
 *    - Symbol RSI(10) closes below 30; buy next trading day's open
 *
 * Exit for both:
 * - Symbol RSI(10) closes above 40, or 10 trading days pass; sell next trading day's open
 *
 * Run:
 *   npx tsx server/scripts/backtest-rayner-rsi-universe.ts
 */
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { initStorage, storage } from "../storage";
import type { getStockBarsRange, StockBar } from "../alpaca-client";
import type { HistoricalBarCacheRow, InsertHistoricalBarCache } from "@shared/schema";

type StrategyVariant = "market_filter_only" | "market_and_symbol_trend";
type UniverseGroup = "sp500_current" | "etf";
type DataSource = "yahoo" | "alpaca";

type DailyBar = {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

type IndicatorBar = DailyBar & {
  sma200: number | null;
  rsi10: number | null;
  adv20: number | null;
};

type SymbolMeta = {
  symbol: string;
  group: UniverseGroup;
};

type Trade = {
  variant: StrategyVariant;
  group: UniverseGroup;
  symbol: string;
  signalDate: string;
  entryDate: string;
  exitSignalDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  returnPct: number;
  holdTradingDays: number;
  exitReason: "rsi_above_40" | "max_hold_10_days" | "end_of_range";
  signalClose: number;
  signalSma200: number | null;
  signalRsi10: number;
  spyClose: number;
  spySma200: number;
};

type AggregateSummary = {
  label: string;
  tradeCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  wilson95Pct: { low: number; high: number };
  averageTradeReturnPct: number;
  medianTradeReturnPct: number;
  averageWinPct: number;
  averageLossPct: number;
  profitFactor: number;
  payoffRatio: number;
  expectancyPct: number;
  maxConsecutiveLosses: number;
  averageHoldDays: number;
  exitReasons: Record<string, number>;
};

type PortfolioSummary = {
  variant: StrategyVariant;
  initialCapital: number;
  finalEquity: number;
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  exposurePct: number;
  executedTrades: number;
  skippedForCapacity: number;
  maxOpenPositions: number;
  slotWeightPct: number;
};

type UniverseResult = {
  generatedAt: string;
  source: {
    video: string;
    writtenRules: string;
    currentConstituents: string;
  };
  config: {
    dataSource: DataSource;
    startDate: string;
    endDate: string;
    warmupStartDate: string;
    userId: number;
    minDailyClose: number;
    minAdv20DollarVolume: number;
    maxSymbols: number | null;
    maxOpenPositions: number;
    initialCapital: number;
    notes: string[];
  };
  universe: {
    requestedSymbols: number;
    loadedSymbols: number;
    sp500CurrentSymbols: number;
    etfSymbols: number;
    skippedSymbols: string[];
  };
  summaries: {
    byVariant: Record<StrategyVariant, AggregateSummary>;
    byVariantAndGroup: Record<string, AggregateSummary>;
    portfolio: Record<StrategyVariant, PortfolioSummary>;
  };
  topSymbols: Record<StrategyVariant, Array<{ symbol: string; trades: number; winRatePct: number; avgReturnPct: number }>>;
  bottomSymbols: Record<StrategyVariant, Array<{ symbol: string; trades: number; winRatePct: number; avgReturnPct: number }>>;
  trades: Trade[];
};

const START_DATE = "2016-05-06";
const END_DATE = "2026-05-06";
const INITIAL_CAPITAL = 100_000;
const MAX_OPEN_POSITIONS = 20;
const MIN_DAILY_CLOSE = 5;
const MIN_ADV20_DOLLAR_VOLUME = 5_000_000;
const BATCH_SIZE = 50;
const YAHOO_CONCURRENCY = 12;
let fetchStockBarsRange: typeof getStockBarsRange | null = null;

const ETF_SYMBOLS = [
  "SPY", "QQQ", "DIA", "IWM", "MDY", "RSP",
  "XLK", "XLF", "XLE", "XLV", "XLY", "XLP", "XLI", "XLB", "XLU", "XLRE", "XLC",
  "SMH", "SOXX", "IBB", "XBI", "KRE", "KBE", "IYR", "VNQ", "ITB", "XHB",
  "EFA", "EEM", "EWJ", "EWZ", "FXI", "INDA", "VEA", "VWO",
  "TLT", "IEF", "SHY", "HYG", "LQD", "TIP",
  "GLD", "SLV", "USO", "UNG", "DBC",
  "ARKK", "TQQQ", "SQQQ",
];

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() || fallback : fallback;
}

function parseOptionalIntArg(name: string): number | null {
  const raw = parseArg(name, "");
  if (!raw) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function dateOnly(iso: string): string {
  return iso.slice(0, 10);
}

function addUtcDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return dateOnly(date.toISOString());
}

function round(value: number, digits = 4): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const midpoint = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[midpoint]!;
  return (sorted[midpoint - 1]! + sorted[midpoint]!) / 2;
}

function simpleMovingAverage(values: number[], endIndex: number, period: number): number | null {
  if (endIndex + 1 < period) return null;
  let sum = 0;
  for (let index = endIndex - period + 1; index <= endIndex; index += 1) {
    sum += values[index]!;
  }
  return sum / period;
}

function rsiSeries(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  if (values.length <= period) return result;

  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= period; index += 1) {
    const diff = values[index]! - values[index - 1]!;
    gains += Math.max(diff, 0);
    losses += Math.max(-diff, 0);
  }

  let averageGain = gains / period;
  let averageLoss = losses / period;
  result[period] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);

  for (let index = period + 1; index < values.length; index += 1) {
    const diff = values[index]! - values[index - 1]!;
    averageGain = (averageGain * (period - 1) + Math.max(diff, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-diff, 0)) / period;
    result[index] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
  }

  return result;
}

function addIndicators(bars: DailyBar[]): IndicatorBar[] {
  const closes = bars.map((bar) => bar.c);
  const rsi10 = rsiSeries(closes, 10);
  return bars.map((bar, index) => {
    const advBars = bars.slice(Math.max(0, index - 19), index + 1);
    const adv20 = advBars.length === 20
      ? advBars.reduce((sum, row) => sum + row.c * row.v, 0) / 20
      : null;
    return {
      ...bar,
      sma200: simpleMovingAverage(closes, index, 200),
      rsi10: rsi10[index] ?? null,
      adv20,
    };
  });
}

function mapCacheRows(rows: HistoricalBarCacheRow[]): DailyBar[] {
  return rows.map((row) => ({
    t: row.timestamp,
    o: Number(row.open),
    h: Number(row.high),
    l: Number(row.low),
    c: Number(row.close),
    v: Number(row.volume),
  }));
}

function mapStockBarsToCacheRows(
  symbol: string,
  bars: StockBar[],
  fetchedAt: string,
): InsertHistoricalBarCache[] {
  return bars.map((bar) => ({
    userId: 1,
    symbol,
    assetType: "stock",
    timeframe: "1Day",
    timestamp: bar.t,
    open: bar.o,
    high: bar.h,
    low: bar.l,
    close: bar.c,
    volume: bar.v ?? 0,
    fetchedAt,
  }));
}

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

async function fetchCurrentSp500Symbols(): Promise<string[]> {
  const html = await fetch("https://en.wikipedia.org/wiki/List_of_S%26P_500_companies")
    .then((response) => {
      if (!response.ok) throw new Error(`Wikipedia returned ${response.status}`);
      return response.text();
    });
  const marker = html.indexOf('id="constituents"');
  const tableStart = html.lastIndexOf("<table", marker);
  const tableEnd = html.indexOf("</table>", tableStart);
  if (marker < 0 || tableStart < 0 || tableEnd < 0) {
    throw new Error("Could not locate S&P 500 constituents table.");
  }

  const table = html.slice(tableStart, tableEnd);
  const rows = table.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  const symbols: string[] = [];
  for (const row of rows) {
    const match = row.match(/<td>\s*<a[^>]*>([A-Z][A-Z.\-]*)<\/a>/);
    if (match?.[1]) symbols.push(normalizeSymbol(match[1]));
  }
  return Array.from(new Set(symbols));
}

async function safeFetchBarsRange(
  symbols: string[],
  startIso: string,
  endIso: string,
  userId: number,
): Promise<Map<string, StockBar[]>> {
  if (!fetchStockBarsRange) {
    throw new Error("Alpaca stock bar fetcher was not initialized.");
  }
  try {
    return await fetchStockBarsRange(symbols, "1Day", startIso, endIso, userId);
  } catch (error) {
    if (symbols.length <= 1) {
      console.warn(`[rayner-universe] Skipping ${symbols[0]}: ${error instanceof Error ? error.message : String(error)}`);
      return new Map();
    }
    const midpoint = Math.floor(symbols.length / 2);
    const left = await safeFetchBarsRange(symbols.slice(0, midpoint), startIso, endIso, userId);
    const right = await safeFetchBarsRange(symbols.slice(midpoint), startIso, endIso, userId);
    return new Map([...Array.from(left.entries()), ...Array.from(right.entries())]);
  }
}

async function loadDailyBars(params: {
  symbols: string[];
  startIso: string;
  endIso: string;
  userId: number;
}): Promise<Map<string, DailyBar[]>> {
  const loaded = new Map<string, DailyBar[]>();
  const missing: string[] = [];

  for (const symbol of params.symbols) {
    const cached = await storage.getHistoricalBars(params.userId, symbol, "1Day", params.startIso, params.endIso);
    const hasUsableData = cached.length > 0 && cached[cached.length - 1]!.timestamp >= params.endIso.slice(0, 10);
    if (hasUsableData) {
      loaded.set(symbol, mapCacheRows(cached));
    } else {
      missing.push(symbol);
    }
  }

  console.log(`[rayner-universe] Cache hit ${loaded.size}/${params.symbols.length}; fetching ${missing.length}`);

  for (let index = 0; index < missing.length; index += BATCH_SIZE) {
    const chunk = missing.slice(index, index + BATCH_SIZE);
    console.log(`[rayner-universe] Fetching chunk ${Math.floor(index / BATCH_SIZE) + 1}/${Math.ceil(missing.length / BATCH_SIZE)} (${chunk.length} symbols)`);
    const fetched = await safeFetchBarsRange(chunk, params.startIso, params.endIso, params.userId);
    console.log(`[rayner-universe] Chunk returned ${fetched.size}/${chunk.length} symbols`);
    const fetchedAt = new Date().toISOString();
    let rowsPersisted = 0;
    for (const [symbol, bars] of Array.from(fetched.entries())) {
      if (bars.length === 0) continue;
      await storage.upsertHistoricalBars(params.userId, mapStockBarsToCacheRows(symbol, bars, fetchedAt));
      rowsPersisted += bars.length;
      loaded.set(symbol, bars.map((bar) => ({
        t: bar.t,
        o: bar.o,
        h: bar.h,
        l: bar.l,
        c: bar.c,
        v: bar.v ?? 0,
      })));
    }
    console.log(`[rayner-universe] Chunk persisted ${rowsPersisted} bars; loaded=${loaded.size}/${params.symbols.length}`);
  }

  return loaded;
}

function yahooSymbol(symbol: string): string {
  return symbol.replace(/\./g, "-");
}

function yahooCachePath(symbol: string, startDate: string, endDate: string): string {
  const safeSymbol = symbol.replace(/[^A-Z0-9.-]/gi, "_");
  return path.join(process.cwd(), "data", "yahoo-daily-cache", `${safeSymbol}-${startDate}-to-${endDate}.json`);
}

async function readYahooCache(symbol: string, startDate: string, endDate: string): Promise<DailyBar[] | null> {
  try {
    const raw = await readFile(yahooCachePath(symbol, startDate, endDate), "utf8");
    const parsed = JSON.parse(raw) as { bars?: DailyBar[] };
    return Array.isArray(parsed.bars) && parsed.bars.length > 0 ? parsed.bars : null;
  } catch {
    return null;
  }
}

async function writeYahooCache(symbol: string, startDate: string, endDate: string, bars: DailyBar[]): Promise<void> {
  const filePath = yahooCachePath(symbol, startDate, endDate);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify({ symbol, startDate, endDate, bars }, null, 2)}\n`, "utf8");
}

async function fetchYahooDailyBars(symbol: string, startDate: string, endDate: string): Promise<DailyBar[]> {
  const cached = await readYahooCache(symbol, startDate, endDate);
  if (cached) return cached;

  const period1 = Math.floor(new Date(`${startDate}T00:00:00.000Z`).getTime() / 1000);
  const endExclusive = new Date(`${endDate}T00:00:00.000Z`);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  const period2 = Math.floor(endExclusive.getTime() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}?period1=${period1}&period2=${period2}&interval=1d&events=history&includeAdjustedClose=true`;
  const response = await fetch(url, {
    headers: {
      "user-agent": "Mozilla/5.0 trading-bot backtest research",
    },
  });
  if (!response.ok) {
    throw new Error(`Yahoo returned ${response.status}`);
  }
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
          adjclose?: Array<{ adjclose?: Array<number | null> }>;
        };
      }>;
      error?: { description?: string };
    };
  };
  const result = payload.chart?.result?.[0];
  if (!result?.timestamp || !result.indicators?.quote?.[0]) {
    const description = payload.chart?.error?.description ?? "no result";
    throw new Error(`Yahoo chart unavailable: ${description}`);
  }

  const quote = result.indicators.quote[0];
  const adjClose = result.indicators.adjclose?.[0]?.adjclose ?? [];
  const bars: DailyBar[] = [];
  for (let index = 0; index < result.timestamp.length; index += 1) {
    const open = quote.open?.[index];
    const high = quote.high?.[index];
    const low = quote.low?.[index];
    const close = quote.close?.[index];
    const volume = quote.volume?.[index];
    if (open == null || high == null || low == null || close == null || volume == null || close <= 0) {
      continue;
    }
    const adjustment = adjClose[index] != null && adjClose[index]! > 0 ? adjClose[index]! / close : 1;
    bars.push({
      t: new Date(result.timestamp[index]! * 1000).toISOString(),
      o: open * adjustment,
      h: high * adjustment,
      l: low * adjustment,
      c: close * adjustment,
      v: volume,
    });
  }
  if (bars.length > 0) await writeYahooCache(symbol, startDate, endDate, bars);
  return bars;
}

async function loadDailyBarsFromYahoo(params: {
  symbols: string[];
  startDate: string;
  endDate: string;
}): Promise<Map<string, DailyBar[]>> {
  const loaded = new Map<string, DailyBar[]>();
  let cursor = 0;
  let completed = 0;

  async function worker(): Promise<void> {
    while (cursor < params.symbols.length) {
      const index = cursor;
      cursor += 1;
      const symbol = params.symbols[index]!;
      try {
        const bars = await fetchYahooDailyBars(symbol, params.startDate, params.endDate);
        if (bars.length > 0) loaded.set(symbol, bars);
      } catch (error) {
        console.warn(`[rayner-universe] Yahoo skipped ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        completed += 1;
        if (completed % 25 === 0 || completed === params.symbols.length) {
          console.log(`[rayner-universe] Yahoo loaded ${loaded.size}/${completed} processed (${params.symbols.length} requested)`);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(YAHOO_CONCURRENCY, params.symbols.length) }, () => worker()));
  return loaded;
}

function buildDateMap(bars: IndicatorBar[]): Map<string, IndicatorBar> {
  return new Map(bars.map((bar) => [dateOnly(bar.t), bar]));
}

function passesSymbolLiquidity(bar: IndicatorBar): boolean {
  return (
    bar.c >= MIN_DAILY_CLOSE &&
    bar.adv20 != null &&
    bar.adv20 >= MIN_ADV20_DOLLAR_VOLUME
  );
}

function isEntrySignal(params: {
  variant: StrategyVariant;
  symbolBar: IndicatorBar;
  spyBar: IndicatorBar | undefined;
  startDate: string;
  endDate: string;
}): boolean {
  const day = dateOnly(params.symbolBar.t);
  if (day < params.startDate || day > params.endDate) return false;
  if (params.symbolBar.rsi10 == null || params.symbolBar.rsi10 >= 30) return false;
  if (!passesSymbolLiquidity(params.symbolBar)) return false;
  if (!params.spyBar?.sma200 || params.spyBar.c <= params.spyBar.sma200) return false;
  if (params.variant === "market_and_symbol_trend") {
    if (!params.symbolBar.sma200 || params.symbolBar.c <= params.symbolBar.sma200) return false;
  }
  return true;
}

function runSymbolVariant(params: {
  variant: StrategyVariant;
  meta: SymbolMeta;
  symbolBars: IndicatorBar[];
  spyByDate: Map<string, IndicatorBar>;
  startDate: string;
  endDate: string;
}): Trade[] {
  const trades: Trade[] = [];
  let index = 0;
  while (index < params.symbolBars.length - 1) {
    const signalBar = params.symbolBars[index]!;
    const signalDay = dateOnly(signalBar.t);
    const spyBar = params.spyByDate.get(signalDay);
    if (!isEntrySignal({
      variant: params.variant,
      symbolBar: signalBar,
      spyBar,
      startDate: params.startDate,
      endDate: params.endDate,
    })) {
      index += 1;
      continue;
    }

    const entryIndex = index + 1;
    const entryBar = params.symbolBars[entryIndex]!;
    if (dateOnly(entryBar.t) > params.endDate) break;

    let exitIndex: number | null = null;
    let exitSignalIndex: number | null = null;
    let exitReason: Trade["exitReason"] = "end_of_range";

    for (let holdOffset = 0; holdOffset < 10 && entryIndex + holdOffset < params.symbolBars.length; holdOffset += 1) {
      const evaluationIndex = entryIndex + holdOffset;
      const evaluationBar = params.symbolBars[evaluationIndex]!;
      const exitCandidateIndex = evaluationIndex + 1;
      if (evaluationBar.rsi10 != null && evaluationBar.rsi10 > 40) {
        exitIndex = exitCandidateIndex < params.symbolBars.length ? exitCandidateIndex : evaluationIndex;
        exitSignalIndex = evaluationIndex;
        exitReason = "rsi_above_40";
        break;
      }
      if (holdOffset === 9) {
        exitIndex = exitCandidateIndex < params.symbolBars.length ? exitCandidateIndex : evaluationIndex;
        exitSignalIndex = evaluationIndex;
        exitReason = "max_hold_10_days";
        break;
      }
      if (dateOnly(evaluationBar.t) >= params.endDate) {
        exitIndex = evaluationIndex;
        exitSignalIndex = evaluationIndex;
        exitReason = "end_of_range";
        break;
      }
    }

    if (exitIndex == null) {
      exitIndex = params.symbolBars.length - 1;
      exitSignalIndex = exitIndex;
      exitReason = "end_of_range";
    }

    const exitBar = params.symbolBars[exitIndex]!;
    const exitPrice = exitIndex === exitSignalIndex ? exitBar.c : exitBar.o;
    const returnPct = ((exitPrice - entryBar.o) / entryBar.o) * 100;
    trades.push({
      variant: params.variant,
      group: params.meta.group,
      symbol: params.meta.symbol,
      signalDate: signalDay,
      entryDate: dateOnly(entryBar.t),
      exitSignalDate: dateOnly(params.symbolBars[exitSignalIndex ?? exitIndex]!.t),
      exitDate: dateOnly(exitBar.t),
      entryPrice: round(entryBar.o, 4),
      exitPrice: round(exitPrice, 4),
      returnPct: round(returnPct, 4),
      holdTradingDays: Math.max(1, (exitSignalIndex ?? exitIndex) - entryIndex + 1),
      exitReason,
      signalClose: round(signalBar.c, 4),
      signalSma200: signalBar.sma200 == null ? null : round(signalBar.sma200, 4),
      signalRsi10: round(signalBar.rsi10 ?? 0, 4),
      spyClose: round(spyBar?.c ?? 0, 4),
      spySma200: round(spyBar?.sma200 ?? 0, 4),
    });

    index = Math.max(exitIndex, entryIndex) + 1;
  }

  return trades;
}

function wilsonInterval(wins: number, total: number): { low: number; high: number } {
  if (total === 0) return { low: 0, high: 0 };
  const z = 1.96;
  const p = wins / total;
  const denominator = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denominator;
  return {
    low: round((center - margin) * 100, 2),
    high: round((center + margin) * 100, 2),
  };
}

function aggregate(label: string, trades: Trade[]): AggregateSummary {
  const wins = trades.filter((trade) => trade.returnPct > 0);
  const losses = trades.filter((trade) => trade.returnPct <= 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.returnPct, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.returnPct, 0));
  const averageWin = wins.length > 0 ? grossProfit / wins.length : 0;
  const averageLoss = losses.length > 0 ? losses.reduce((sum, trade) => sum + trade.returnPct, 0) / losses.length : 0;
  let consecutiveLosses = 0;
  let maxConsecutiveLosses = 0;
  for (const trade of [...trades].sort((left, right) => left.exitDate.localeCompare(right.exitDate))) {
    if (trade.returnPct <= 0) {
      consecutiveLosses += 1;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, consecutiveLosses);
    } else {
      consecutiveLosses = 0;
    }
  }

  return {
    label,
    tradeCount: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: trades.length > 0 ? round((wins.length / trades.length) * 100, 2) : 0,
    wilson95Pct: wilsonInterval(wins.length, trades.length),
    averageTradeReturnPct: trades.length > 0 ? round(trades.reduce((sum, trade) => sum + trade.returnPct, 0) / trades.length, 4) : 0,
    medianTradeReturnPct: round(median(trades.map((trade) => trade.returnPct)), 4),
    averageWinPct: round(averageWin, 4),
    averageLossPct: round(averageLoss, 4),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 4) : grossProfit > 0 ? 999 : 0,
    payoffRatio: averageLoss !== 0 ? round(averageWin / Math.abs(averageLoss), 4) : 0,
    expectancyPct: trades.length > 0 ? round(trades.reduce((sum, trade) => sum + trade.returnPct, 0) / trades.length, 4) : 0,
    maxConsecutiveLosses,
    averageHoldDays: trades.length > 0 ? round(trades.reduce((sum, trade) => sum + trade.holdTradingDays, 0) / trades.length, 2) : 0,
    exitReasons: trades.reduce<Record<string, number>>((counts, trade) => {
      counts[trade.exitReason] = (counts[trade.exitReason] ?? 0) + 1;
      return counts;
    }, {}),
  };
}

function summarizeBySymbol(trades: Trade[], take = 10): {
  top: Array<{ symbol: string; trades: number; winRatePct: number; avgReturnPct: number }>;
  bottom: Array<{ symbol: string; trades: number; winRatePct: number; avgReturnPct: number }>;
} {
  const grouped = new Map<string, Trade[]>();
  for (const trade of trades) {
    const rows = grouped.get(trade.symbol) ?? [];
    rows.push(trade);
    grouped.set(trade.symbol, rows);
  }
  const rows = Array.from(grouped.entries())
    .filter(([, symbolTrades]) => symbolTrades.length >= 3)
    .map(([symbol, symbolTrades]) => ({
      symbol,
      trades: symbolTrades.length,
      winRatePct: round((symbolTrades.filter((trade) => trade.returnPct > 0).length / symbolTrades.length) * 100, 2),
      avgReturnPct: round(symbolTrades.reduce((sum, trade) => sum + trade.returnPct, 0) / symbolTrades.length, 4),
    }))
    .sort((left, right) => right.avgReturnPct - left.avgReturnPct);
  return {
    top: rows.slice(0, take),
    bottom: rows.slice(-take).reverse(),
  };
}

function simulatePortfolio(params: {
  variant: StrategyVariant;
  trades: Trade[];
  startDate: string;
  endDate: string;
  tradingDays: string[];
}): PortfolioSummary {
  let cash = INITIAL_CAPITAL;
  let peak = INITIAL_CAPITAL;
  let maxDrawdownPct = 0;
  let skippedForCapacity = 0;
  let executedTrades = 0;
  let exposedDays = 0;
  const open: Array<{ exitDate: string; pnlMultiplier: number; capital: number }> = [];
  const tradesByEntry = new Map<string, Trade[]>();

  for (const trade of params.trades.filter((trade) => trade.variant === params.variant)) {
    const rows = tradesByEntry.get(trade.entryDate) ?? [];
    rows.push(trade);
    tradesByEntry.set(trade.entryDate, rows);
  }

  for (const day of params.tradingDays.filter((date) => date >= params.startDate && date <= params.endDate)) {
    const closing = open.filter((position) => position.exitDate === day);
    for (const position of closing) {
      cash += position.capital * position.pnlMultiplier;
    }
    for (let index = open.length - 1; index >= 0; index -= 1) {
      if (open[index]!.exitDate === day) open.splice(index, 1);
    }

    const candidates = (tradesByEntry.get(day) ?? []).sort((left, right) => {
      const byRsi = left.signalRsi10 - right.signalRsi10;
      return byRsi !== 0 ? byRsi : left.symbol.localeCompare(right.symbol);
    });
    for (const trade of candidates) {
      if (open.length >= MAX_OPEN_POSITIONS) {
        skippedForCapacity += 1;
        continue;
      }
      const capital = cash / Math.max(1, MAX_OPEN_POSITIONS - open.length);
      cash -= capital;
      open.push({
        exitDate: trade.exitDate,
        pnlMultiplier: 1 + trade.returnPct / 100,
        capital,
      });
      executedTrades += 1;
    }

    const markedEquity = cash + open.reduce((sum, position) => sum + position.capital, 0);
    peak = Math.max(peak, markedEquity);
    maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - markedEquity) / peak) * 100);
    if (open.length > 0) exposedDays += 1;
  }

  for (const position of open) {
    cash += position.capital * position.pnlMultiplier;
  }

  const totalReturnPct = ((cash - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100;
  const years = (new Date(`${params.endDate}T00:00:00.000Z`).getTime() - new Date(`${params.startDate}T00:00:00.000Z`).getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  return {
    variant: params.variant,
    initialCapital: INITIAL_CAPITAL,
    finalEquity: round(cash, 2),
    totalReturnPct: round(totalReturnPct, 2),
    cagrPct: years > 0 ? round((Math.pow(cash / INITIAL_CAPITAL, 1 / years) - 1) * 100, 2) : 0,
    maxDrawdownPct: round(maxDrawdownPct, 2),
    exposurePct: params.tradingDays.length > 0 ? round((exposedDays / params.tradingDays.length) * 100, 2) : 0,
    executedTrades,
    skippedForCapacity,
    maxOpenPositions: MAX_OPEN_POSITIONS,
    slotWeightPct: round(100 / MAX_OPEN_POSITIONS, 2),
  };
}

async function main(): Promise<void> {
  const startDate = parseArg("start", START_DATE);
  const endDate = parseArg("end", END_DATE);
  const userId = Number.parseInt(parseArg("user", "1"), 10);
  const maxSymbols = parseOptionalIntArg("max-symbols");
  const dataSource = parseArg("data-source", "yahoo") === "alpaca" ? "alpaca" : "yahoo";
  const warmupStartDate = addUtcDays(startDate, -320);
  const startIso = `${warmupStartDate}T00:00:00.000Z`;
  const endIso = `${endDate}T23:59:59.999Z`;

  await initStorage();
  if (dataSource === "alpaca") {
    process.env.ALPACA_BAR_FETCH_RPS = process.env.ALPACA_BAR_FETCH_RPS || "100";
    fetchStockBarsRange = (await import("../alpaca-client")).getStockBarsRange;
  }

  console.log("[rayner-universe] Loading current S&P 500 symbols from Wikipedia");
  const sp500Symbols = await fetchCurrentSp500Symbols();
  const metas = new Map<string, SymbolMeta>();
  for (const symbol of sp500Symbols) metas.set(symbol, { symbol, group: "sp500_current" });
  for (const symbol of ETF_SYMBOLS) metas.set(symbol, { symbol, group: "etf" });
  const requestedSymbols = Array.from(metas.keys()).slice(0, maxSymbols ?? undefined);

  if (!requestedSymbols.includes("SPY")) requestedSymbols.unshift("SPY");
  console.log(`[rayner-universe] Universe size ${requestedSymbols.length} (${sp500Symbols.length} S&P rows + ${ETF_SYMBOLS.length} ETFs before de-dupe)`);

  const rawBars = dataSource === "yahoo"
    ? await loadDailyBarsFromYahoo({
      symbols: requestedSymbols,
      startDate: warmupStartDate,
      endDate,
    })
    : await loadDailyBars({
      symbols: requestedSymbols,
      startIso,
      endIso,
      userId,
    });

  const spyRaw = rawBars.get("SPY");
  if (!spyRaw || spyRaw.length < 220) {
    throw new Error("SPY history is required for the market trend filter.");
  }

  const spyBars = addIndicators(spyRaw.sort((left, right) => left.t.localeCompare(right.t)));
  const spyByDate = buildDateMap(spyBars);
  const allTrades: Trade[] = [];
  const skippedSymbols: string[] = [];

  for (const symbol of requestedSymbols) {
    const bars = rawBars.get(symbol);
    const meta = metas.get(symbol) ?? { symbol, group: "sp500_current" as const };
    if (!bars || bars.length < 220) {
      skippedSymbols.push(symbol);
      continue;
    }
    const symbolBars = addIndicators(bars.sort((left, right) => left.t.localeCompare(right.t)));
    allTrades.push(...runSymbolVariant({
      variant: "market_filter_only",
      meta,
      symbolBars,
      spyByDate,
      startDate,
      endDate,
    }));
    allTrades.push(...runSymbolVariant({
      variant: "market_and_symbol_trend",
      meta,
      symbolBars,
      spyByDate,
      startDate,
      endDate,
    }));
  }

  allTrades.sort((left, right) => {
    const byDate = left.entryDate.localeCompare(right.entryDate);
    if (byDate !== 0) return byDate;
    const byVariant = left.variant.localeCompare(right.variant);
    return byVariant !== 0 ? byVariant : left.symbol.localeCompare(right.symbol);
  });

  const tradingDays = Array.from(new Set(spyBars.map((bar) => dateOnly(bar.t)))).sort();
  const marketOnlyTrades = allTrades.filter((trade) => trade.variant === "market_filter_only");
  const strictTrades = allTrades.filter((trade) => trade.variant === "market_and_symbol_trend");
  const marketOnlySymbols = summarizeBySymbol(marketOnlyTrades);
  const strictSymbols = summarizeBySymbol(strictTrades);
  const result: UniverseResult = {
    generatedAt: new Date().toISOString(),
    source: {
      video: "https://www.youtube.com/watch?v=W8ENIXvcGlQ",
      writtenRules: "https://www.tradingwithrayner.com/trading-strategy-winning-rate-of-88-89/",
      currentConstituents: "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies",
    },
    config: {
      dataSource,
      startDate,
      endDate,
      warmupStartDate,
      userId,
      minDailyClose: MIN_DAILY_CLOSE,
      minAdv20DollarVolume: MIN_ADV20_DOLLAR_VOLUME,
      maxSymbols,
      maxOpenPositions: MAX_OPEN_POSITIONS,
      initialCapital: INITIAL_CAPITAL,
      notes: [
        "Uses current S&P 500 constituents across the full historical window, which introduces survivorship bias.",
        dataSource === "yahoo"
          ? "Uses Yahoo chart daily bars with split/dividend-adjusted OHLC via adjusted-close factors."
          : "Uses Alpaca daily bars from the configured stock data feed.",
        "Returns exclude commissions, slippage, borrow constraints, taxes, and market impact.",
        "Aggregate win-rate tests each symbol independently with one open trade per symbol.",
        "Portfolio simulation admits up to 20 concurrent equal-slot positions and ranks same-day entries by lowest RSI.",
      ],
    },
    universe: {
      requestedSymbols: requestedSymbols.length,
      loadedSymbols: requestedSymbols.length - skippedSymbols.length,
      sp500CurrentSymbols: requestedSymbols.filter((symbol) => metas.get(symbol)?.group === "sp500_current").length,
      etfSymbols: requestedSymbols.filter((symbol) => metas.get(symbol)?.group === "etf").length,
      skippedSymbols,
    },
    summaries: {
      byVariant: {
        market_filter_only: aggregate("Market filter only", marketOnlyTrades),
        market_and_symbol_trend: aggregate("Market + symbol trend", strictTrades),
      },
      byVariantAndGroup: {
        market_filter_only_sp500_current: aggregate("Market filter only / current S&P 500", marketOnlyTrades.filter((trade) => trade.group === "sp500_current")),
        market_filter_only_etf: aggregate("Market filter only / ETFs", marketOnlyTrades.filter((trade) => trade.group === "etf")),
        market_and_symbol_trend_sp500_current: aggregate("Market + symbol trend / current S&P 500", strictTrades.filter((trade) => trade.group === "sp500_current")),
        market_and_symbol_trend_etf: aggregate("Market + symbol trend / ETFs", strictTrades.filter((trade) => trade.group === "etf")),
      },
      portfolio: {
        market_filter_only: simulatePortfolio({ variant: "market_filter_only", trades: allTrades, startDate, endDate, tradingDays }),
        market_and_symbol_trend: simulatePortfolio({ variant: "market_and_symbol_trend", trades: allTrades, startDate, endDate, tradingDays }),
      },
    },
    topSymbols: {
      market_filter_only: marketOnlySymbols.top,
      market_and_symbol_trend: strictSymbols.top,
    },
    bottomSymbols: {
      market_filter_only: marketOnlySymbols.bottom,
      market_and_symbol_trend: strictSymbols.bottom,
    },
    trades: allTrades,
  };

  const outDir = path.join(process.cwd(), "data");
  await mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, `rayner-rsi-universe-${startDate}-to-${endDate}.json`);
  await writeFile(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");

  const now = new Date().toISOString();
  const run = await storage.createBacktestRun({
    kind: "backtest",
    status: "completed",
    configJson: JSON.stringify(result.config),
    resultJson: JSON.stringify(result),
    summaryJson: JSON.stringify({
      totalTrades: result.summaries.byVariant.market_filter_only.tradeCount,
      winRate: result.summaries.byVariant.market_filter_only.winRatePct / 100,
      totalNetPnL: round(INITIAL_CAPITAL * (result.summaries.portfolio.market_filter_only.totalReturnPct / 100), 2),
      expectancy: result.summaries.byVariant.market_filter_only.expectancyPct,
      profitFactor: result.summaries.byVariant.market_filter_only.profitFactor,
      maxDrawdownPct: result.summaries.portfolio.market_filter_only.maxDrawdownPct / 100,
      sharpeRatio: 0,
      byStrategy: result.summaries.byVariant,
    }),
    progressJson: JSON.stringify({
      phase: "completed",
      progressPct: 100,
      message: `Rayner broad universe backtest complete with ${allTrades.length} variant trades`,
    }),
    errorMessage: null,
    createdAt: now,
    startedAt: now,
    completedAt: now,
    trainingGeneratedAt: null,
  }, userId);

  console.log(`[rayner-universe] Saved JSON: ${outPath}`);
  console.log(`[rayner-universe] Saved backtest_runs id: ${run.id}`);
  console.log(JSON.stringify({
    universe: result.universe,
    marketFilterOnly: result.summaries.byVariant.market_filter_only,
    marketAndSymbolTrend: result.summaries.byVariant.market_and_symbol_trend,
    portfolio: result.summaries.portfolio,
  }, null, 2));
}

main().catch((error) => {
  console.error("[rayner-universe] Fatal:", error);
  process.exit(1);
});
