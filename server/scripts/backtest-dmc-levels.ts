/**
 * Mechanical proxy for Dumb Money Concepts (DMC) from:
 * https://www.youtube.com/watch?v=MzZ0b_ZVeQw
 *
 * Video rules translated into testable form:
 * - Draw untested weekly/monthly candle-body levels.
 * - Long: price attempts to lose a support/body level, then closes back above it.
 * - Short: price attempts to gain a resistance/body level, then closes back below it.
 * - Entry: next daily open.
 * - Stop: behind the next level behind, falling back to 2 ATR.
 * - Target: next opposite key level, falling back to 1.5R.
 *
 * This is intentionally a proxy: the video says the creator's exact stops/targets
 * and nuances are taught elsewhere/live, so those missing rules must be made explicit.
 */
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { initStorage, storage } from "../storage";

type Variant = "all_rejections" | "spy_200_aligned";
type UniverseGroup = "sp500_current" | "etf";
type Side = "long" | "short";
type ExitReason = "target" | "stop" | "max_hold" | "end_of_range";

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
  atr14: number | null;
};

type Level = {
  id: string;
  price: number;
  kind: "support" | "resistance";
  timeframe: "weekly" | "monthly";
  createdAfter: string;
};

type SymbolMeta = {
  symbol: string;
  group: UniverseGroup;
};

type Trade = {
  variant: Variant;
  group: UniverseGroup;
  symbol: string;
  side: Side;
  timeframe: "weekly" | "monthly";
  signalDate: string;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  stopPrice: number;
  targetPrice: number;
  levelPrice: number;
  returnPct: number;
  riskRewardAtEntry: number;
  holdTradingDays: number;
  exitReason: ExitReason;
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
  maxConsecutiveLosses: number;
  byExitReason: Record<string, number>;
};

type DmcResult = {
  generatedAt: string;
  source: {
    video: string;
    transcriptPath: string;
    currentConstituents: string;
  };
  config: {
    startDate: string;
    endDate: string;
    warmupStartDate: string;
    maxHoldTradingDays: number;
    minDailyClose: number;
    minAdv20DollarVolume: number;
    targetFallbackR: number;
    stopFallbackAtr: number;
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
    byVariant: Record<Variant, AggregateSummary>;
    byVariantSide: Record<string, AggregateSummary>;
    byVariantGroup: Record<string, AggregateSummary>;
  };
  topSymbols: Record<Variant, Array<{ symbol: string; trades: number; winRatePct: number; avgReturnPct: number }>>;
  bottomSymbols: Record<Variant, Array<{ symbol: string; trades: number; winRatePct: number; avgReturnPct: number }>>;
  trades: Trade[];
};

const START_DATE = "2016-05-06";
const END_DATE = "2026-05-06";
const MAX_HOLD_TRADING_DAYS = 20;
const MIN_DAILY_CLOSE = 5;
const MIN_ADV20_DOLLAR_VOLUME = 5_000_000;
const TARGET_FALLBACK_R = 1.5;
const STOP_FALLBACK_ATR = 2;
const YAHOO_CONCURRENCY = 12;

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
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function simpleMovingAverage(values: number[], endIndex: number, period: number): number | null {
  if (endIndex + 1 < period) return null;
  let sum = 0;
  for (let index = endIndex - period + 1; index <= endIndex; index += 1) sum += values[index]!;
  return sum / period;
}

function trueRange(current: DailyBar, previous: DailyBar | undefined): number {
  if (!previous) return current.h - current.l;
  return Math.max(current.h - current.l, Math.abs(current.h - previous.c), Math.abs(current.l - previous.c));
}

function addIndicators(bars: DailyBar[]): IndicatorBar[] {
  const closes = bars.map((bar) => bar.c);
  const trueRanges = bars.map((bar, index) => trueRange(bar, bars[index - 1]));
  return bars.map((bar, index) => ({
    ...bar,
    sma200: simpleMovingAverage(closes, index, 200),
    atr14: simpleMovingAverage(trueRanges, index, 14),
  }));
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
  const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 trading-bot backtest research" } });
  if (!response.ok) throw new Error(`Yahoo returned ${response.status}`);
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
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) {
    throw new Error(payload.chart?.error?.description ?? "no chart result");
  }
  const adjClose = result.indicators?.adjclose?.[0]?.adjclose ?? [];
  const bars: DailyBar[] = [];
  for (let index = 0; index < result.timestamp.length; index += 1) {
    const open = quote.open?.[index];
    const high = quote.high?.[index];
    const low = quote.low?.[index];
    const close = quote.close?.[index];
    const volume = quote.volume?.[index];
    if (open == null || high == null || low == null || close == null || volume == null || close <= 0) continue;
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

async function loadDailyBarsFromYahoo(symbols: string[], startDate: string, endDate: string): Promise<Map<string, DailyBar[]>> {
  const loaded = new Map<string, DailyBar[]>();
  let cursor = 0;
  let completed = 0;
  async function worker(): Promise<void> {
    while (cursor < symbols.length) {
      const index = cursor;
      cursor += 1;
      const symbol = symbols[index]!;
      try {
        const bars = await fetchYahooDailyBars(symbol, startDate, endDate);
        if (bars.length > 0) loaded.set(symbol, bars);
      } catch (error) {
        console.warn(`[dmc] Yahoo skipped ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        completed += 1;
        if (completed % 50 === 0 || completed === symbols.length) {
          console.log(`[dmc] Yahoo loaded ${loaded.size}/${completed} processed (${symbols.length} requested)`);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(YAHOO_CONCURRENCY, symbols.length) }, () => worker()));
  return loaded;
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
  if (marker < 0 || tableStart < 0 || tableEnd < 0) throw new Error("Could not locate S&P 500 table.");
  const rows = html.slice(tableStart, tableEnd).match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  const symbols: string[] = [];
  for (const row of rows) {
    const match = row.match(/<td>\s*<a[^>]*>([A-Z][A-Z.\-]*)<\/a>/);
    if (match?.[1]) symbols.push(match[1].trim().toUpperCase());
  }
  return Array.from(new Set(symbols));
}

function periodKey(bar: DailyBar, timeframe: "weekly" | "monthly"): string {
  const date = new Date(bar.t);
  if (timeframe === "monthly") return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((copy.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${copy.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function buildLevels(bars: DailyBar[]): Level[] {
  const levels: Level[] = [];
  for (const timeframe of ["weekly", "monthly"] as const) {
    let currentKey: string | null = null;
    let bucket: DailyBar[] = [];
    const flush = () => {
      if (bucket.length < 2) return;
      const first = bucket[0]!;
      const last = bucket[bucket.length - 1]!;
      const bodyLow = Math.min(first.o, last.c);
      const bodyHigh = Math.max(first.o, last.c);
      const createdAfter = dateOnly(last.t);
      if (bodyLow > 0) {
        levels.push({
          id: `${timeframe}:${createdAfter}:support:${round(bodyLow, 4)}`,
          price: bodyLow,
          kind: "support",
          timeframe,
          createdAfter,
        });
      }
      if (bodyHigh > 0 && Math.abs(bodyHigh - bodyLow) / bodyHigh > 0.0005) {
        levels.push({
          id: `${timeframe}:${createdAfter}:resistance:${round(bodyHigh, 4)}`,
          price: bodyHigh,
          kind: "resistance",
          timeframe,
          createdAfter,
        });
      }
    };
    for (const bar of bars) {
      const key = periodKey(bar, timeframe);
      if (currentKey != null && key !== currentKey) {
        flush();
        bucket = [];
      }
      currentKey = key;
      bucket.push(bar);
    }
  }
  return levels.sort((left, right) => left.createdAfter.localeCompare(right.createdAfter));
}

function averageDollarVolume(bars: IndicatorBar[], index: number, lookback = 20): number {
  if (index + 1 < lookback) return 0;
  let sum = 0;
  for (let offset = index - lookback + 1; offset <= index; offset += 1) {
    const bar = bars[offset]!;
    sum += bar.c * bar.v;
  }
  return sum / lookback;
}

function passesLiquidity(bars: IndicatorBar[], index: number): boolean {
  const bar = bars[index]!;
  return bar.c >= MIN_DAILY_CLOSE && averageDollarVolume(bars, index) >= MIN_ADV20_DOLLAR_VOLUME;
}

function nearestBelow(levels: Level[], price: number): Level | null {
  let best: Level | null = null;
  for (const level of levels) {
    if (level.price < price && (!best || level.price > best.price)) best = level;
  }
  return best;
}

function nearestAbove(levels: Level[], price: number): Level | null {
  let best: Level | null = null;
  for (const level of levels) {
    if (level.price > price && (!best || level.price < best.price)) best = level;
  }
  return best;
}

function isMarketAligned(variant: Variant, side: Side, spyBar: IndicatorBar | undefined): boolean {
  if (variant === "all_rejections") return true;
  if (!spyBar?.sma200) return false;
  return side === "long" ? spyBar.c > spyBar.sma200 : spyBar.c < spyBar.sma200;
}

function chooseSignal(bar: IndicatorBar, activeLevels: Level[]): { side: Side; level: Level } | null {
  const longCandidates = activeLevels
    .filter((level) => level.kind === "support" && bar.l <= level.price && bar.c > level.price)
    .sort((left, right) => right.price - left.price);
  const shortCandidates = activeLevels
    .filter((level) => level.kind === "resistance" && bar.h >= level.price && bar.c < level.price)
    .sort((left, right) => left.price - right.price);
  const longLevel = longCandidates[0];
  const shortLevel = shortCandidates[0];
  if (longLevel && shortLevel) {
    const longRejection = (bar.c - longLevel.price) / Math.max(0.01, bar.h - bar.l);
    const shortRejection = (shortLevel.price - bar.c) / Math.max(0.01, bar.h - bar.l);
    return longRejection >= shortRejection
      ? { side: "long", level: longLevel }
      : { side: "short", level: shortLevel };
  }
  if (longLevel) return { side: "long", level: longLevel };
  if (shortLevel) return { side: "short", level: shortLevel };
  return null;
}

function touchedLevel(bar: IndicatorBar, level: Level): boolean {
  return bar.l <= level.price && bar.h >= level.price;
}

function runSymbolVariant(params: {
  variant: Variant;
  meta: SymbolMeta;
  bars: IndicatorBar[];
  spyByDate: Map<string, IndicatorBar>;
  startDate: string;
  endDate: string;
}): Trade[] {
  const trades: Trade[] = [];
  const levels = buildLevels(params.bars);
  let levelCursor = 0;
  let activeLevels: Level[] = [];
  let index = 0;

  while (index < params.bars.length - 1) {
    const bar = params.bars[index]!;
    const day = dateOnly(bar.t);
    while (levelCursor < levels.length && levels[levelCursor]!.createdAfter < day) {
      activeLevels.push(levels[levelCursor]!);
      levelCursor += 1;
    }

    if (day < params.startDate || day > params.endDate || !passesLiquidity(params.bars, index)) {
      index += 1;
      continue;
    }

    const signal = chooseSignal(bar, activeLevels);
    if (!signal || !isMarketAligned(params.variant, signal.side, params.spyByDate.get(day))) {
      activeLevels = activeLevels.filter((level) => !touchedLevel(bar, level));
      index += 1;
      continue;
    }

    const entryIndex = index + 1;
    const entryBar = params.bars[entryIndex]!;
    if (dateOnly(entryBar.t) > params.endDate) break;
    const entryPrice = entryBar.o;
    const atr = bar.atr14 ?? Math.max(0.01, bar.h - bar.l);
    const behind = signal.side === "long"
      ? nearestBelow(activeLevels, signal.level.price)
      : nearestAbove(activeLevels, signal.level.price);
    const stopPrice = signal.side === "long"
      ? Math.min(signal.level.price - 0.05 * atr, behind?.price ?? signal.level.price - STOP_FALLBACK_ATR * atr)
      : Math.max(signal.level.price + 0.05 * atr, behind?.price ?? signal.level.price + STOP_FALLBACK_ATR * atr);
    const risk = signal.side === "long" ? entryPrice - stopPrice : stopPrice - entryPrice;
    if (!Number.isFinite(risk) || risk <= entryPrice * 0.001) {
      activeLevels = activeLevels.filter((level) => level.id !== signal.level.id && !touchedLevel(bar, level));
      index += 1;
      continue;
    }
    const targetLevel = signal.side === "long"
      ? nearestAbove(activeLevels, entryPrice)
      : nearestBelow(activeLevels, entryPrice);
    const fallbackTarget = signal.side === "long"
      ? entryPrice + TARGET_FALLBACK_R * risk
      : entryPrice - TARGET_FALLBACK_R * risk;
    const targetPrice = targetLevel?.price ?? fallbackTarget;
    const reward = signal.side === "long" ? targetPrice - entryPrice : entryPrice - targetPrice;
    if (!Number.isFinite(reward) || reward <= risk * 0.25) {
      activeLevels = activeLevels.filter((level) => level.id !== signal.level.id && !touchedLevel(bar, level));
      index += 1;
      continue;
    }

    let exitIndex = entryIndex;
    let exitPrice = params.bars[entryIndex]!.c;
    let exitReason: ExitReason = "end_of_range";
    const lastExitIndex = Math.min(params.bars.length - 1, entryIndex + MAX_HOLD_TRADING_DAYS - 1);
    for (let scan = entryIndex; scan <= lastExitIndex; scan += 1) {
      const scanBar = params.bars[scan]!;
      const stopHit = signal.side === "long" ? scanBar.l <= stopPrice : scanBar.h >= stopPrice;
      const targetHit = signal.side === "long" ? scanBar.h >= targetPrice : scanBar.l <= targetPrice;
      exitIndex = scan;
      if (stopHit || targetHit) {
        exitPrice = stopHit ? stopPrice : targetPrice;
        exitReason = stopHit ? "stop" : "target";
        break;
      }
      exitPrice = scanBar.c;
      exitReason = scan === lastExitIndex ? "max_hold" : "end_of_range";
      if (dateOnly(scanBar.t) >= params.endDate) {
        exitReason = "end_of_range";
        break;
      }
    }

    const returnPct = signal.side === "long"
      ? ((exitPrice - entryPrice) / entryPrice) * 100
      : ((entryPrice - exitPrice) / entryPrice) * 100;
    trades.push({
      variant: params.variant,
      group: params.meta.group,
      symbol: params.meta.symbol,
      side: signal.side,
      timeframe: signal.level.timeframe,
      signalDate: day,
      entryDate: dateOnly(entryBar.t),
      exitDate: dateOnly(params.bars[exitIndex]!.t),
      entryPrice: round(entryPrice, 4),
      exitPrice: round(exitPrice, 4),
      stopPrice: round(stopPrice, 4),
      targetPrice: round(targetPrice, 4),
      levelPrice: round(signal.level.price, 4),
      returnPct: round(returnPct, 4),
      riskRewardAtEntry: round(reward / risk, 4),
      holdTradingDays: Math.max(1, exitIndex - entryIndex + 1),
      exitReason,
    });

    const exitDay = dateOnly(params.bars[exitIndex]!.t);
    activeLevels = activeLevels.filter((level) => (
      level.id !== signal.level.id &&
      level.createdAfter > exitDay
        ? true
        : !params.bars.slice(index, exitIndex + 1).some((row) => touchedLevel(row, level))
    ));
    index = exitIndex + 1;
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
  return { low: round((center - margin) * 100, 2), high: round((center + margin) * 100, 2) };
}

function aggregate(label: string, trades: Trade[]): AggregateSummary {
  const wins = trades.filter((trade) => trade.returnPct > 0);
  const losses = trades.filter((trade) => trade.returnPct <= 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.returnPct, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.returnPct, 0));
  let lossRun = 0;
  let maxLossRun = 0;
  for (const trade of [...trades].sort((left, right) => left.exitDate.localeCompare(right.exitDate))) {
    if (trade.returnPct <= 0) {
      lossRun += 1;
      maxLossRun = Math.max(maxLossRun, lossRun);
    } else {
      lossRun = 0;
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
    averageWinPct: wins.length > 0 ? round(grossProfit / wins.length, 4) : 0,
    averageLossPct: losses.length > 0 ? round(losses.reduce((sum, trade) => sum + trade.returnPct, 0) / losses.length, 4) : 0,
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 4) : grossProfit > 0 ? 999 : 0,
    maxConsecutiveLosses: maxLossRun,
    byExitReason: trades.reduce<Record<string, number>>((counts, trade) => {
      counts[trade.exitReason] = (counts[trade.exitReason] ?? 0) + 1;
      return counts;
    }, {}),
  };
}

function summarizeBySymbol(trades: Trade[], take = 10) {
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
  return { top: rows.slice(0, take), bottom: rows.slice(-take).reverse() };
}

async function main(): Promise<void> {
  const startDate = parseArg("start", START_DATE);
  const endDate = parseArg("end", END_DATE);
  const maxSymbols = parseOptionalIntArg("max-symbols");
  const warmupStartDate = addUtcDays(startDate, -420);
  await initStorage();

  console.log("[dmc] Loading current S&P 500 universe");
  const sp500Symbols = await fetchCurrentSp500Symbols();
  const metas = new Map<string, SymbolMeta>();
  for (const symbol of sp500Symbols) metas.set(symbol, { symbol, group: "sp500_current" });
  for (const symbol of ETF_SYMBOLS) metas.set(symbol, { symbol, group: "etf" });
  const requestedSymbols = Array.from(metas.keys()).slice(0, maxSymbols ?? undefined);
  if (!requestedSymbols.includes("SPY")) requestedSymbols.unshift("SPY");

  console.log(`[dmc] Loading Yahoo daily data ${warmupStartDate}..${endDate} for ${requestedSymbols.length} symbols`);
  const rawBars = await loadDailyBarsFromYahoo(requestedSymbols, warmupStartDate, endDate);
  const spyRaw = rawBars.get("SPY");
  if (!spyRaw || spyRaw.length < 220) throw new Error("SPY history required for market-aligned variant.");
  const spyBars = addIndicators(spyRaw.sort((left, right) => left.t.localeCompare(right.t)));
  const spyByDate = new Map(spyBars.map((bar) => [dateOnly(bar.t), bar]));

  const skippedSymbols: string[] = [];
  const trades: Trade[] = [];
  for (const symbol of requestedSymbols) {
    const raw = rawBars.get(symbol);
    if (!raw || raw.length < 260) {
      skippedSymbols.push(symbol);
      continue;
    }
    const meta = metas.get(symbol) ?? { symbol, group: "sp500_current" as const };
    const bars = addIndicators(raw.sort((left, right) => left.t.localeCompare(right.t)));
    for (const variant of ["all_rejections", "spy_200_aligned"] as const) {
      trades.push(...runSymbolVariant({
        variant,
        meta,
        bars,
        spyByDate,
        startDate,
        endDate,
      }));
    }
  }

  trades.sort((left, right) => {
    const byDate = left.entryDate.localeCompare(right.entryDate);
    if (byDate !== 0) return byDate;
    const byVariant = left.variant.localeCompare(right.variant);
    return byVariant !== 0 ? byVariant : left.symbol.localeCompare(right.symbol);
  });
  const allRejections = trades.filter((trade) => trade.variant === "all_rejections");
  const spyAligned = trades.filter((trade) => trade.variant === "spy_200_aligned");
  const allSymbols = summarizeBySymbol(allRejections);
  const alignedSymbols = summarizeBySymbol(spyAligned);

  const result: DmcResult = {
    generatedAt: new Date().toISOString(),
    source: {
      video: "https://www.youtube.com/watch?v=MzZ0b_ZVeQw",
      transcriptPath: "data/youtube-MzZ0b_ZVeQw-transcript.txt",
      currentConstituents: "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies",
    },
    config: {
      startDate,
      endDate,
      warmupStartDate,
      maxHoldTradingDays: MAX_HOLD_TRADING_DAYS,
      minDailyClose: MIN_DAILY_CLOSE,
      minAdv20DollarVolume: MIN_ADV20_DOLLAR_VOLUME,
      targetFallbackR: TARGET_FALLBACK_R,
      stopFallbackAtr: STOP_FALLBACK_ATR,
      notes: [
        "This is a mechanical daily-bar proxy for a discretionary level strategy.",
        "Uses current S&P 500 constituents across history, so stock-universe results have survivorship bias.",
        "Yahoo adjusted daily OHLC is used; no intraday lower-timeframe confirmation is modeled.",
        "If stop and target are both hit on the same daily bar, the stop is assumed first.",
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
        all_rejections: aggregate("All DMC level rejections", allRejections),
        spy_200_aligned: aggregate("DMC rejections aligned with SPY 200 SMA", spyAligned),
      },
      byVariantSide: {
        all_rejections_long: aggregate("All rejections / long", allRejections.filter((trade) => trade.side === "long")),
        all_rejections_short: aggregate("All rejections / short", allRejections.filter((trade) => trade.side === "short")),
        spy_200_aligned_long: aggregate("SPY aligned / long", spyAligned.filter((trade) => trade.side === "long")),
        spy_200_aligned_short: aggregate("SPY aligned / short", spyAligned.filter((trade) => trade.side === "short")),
      },
      byVariantGroup: {
        all_rejections_sp500_current: aggregate("All rejections / current S&P 500", allRejections.filter((trade) => trade.group === "sp500_current")),
        all_rejections_etf: aggregate("All rejections / ETFs", allRejections.filter((trade) => trade.group === "etf")),
        spy_200_aligned_sp500_current: aggregate("SPY aligned / current S&P 500", spyAligned.filter((trade) => trade.group === "sp500_current")),
        spy_200_aligned_etf: aggregate("SPY aligned / ETFs", spyAligned.filter((trade) => trade.group === "etf")),
      },
    },
    topSymbols: {
      all_rejections: allSymbols.top,
      spy_200_aligned: alignedSymbols.top,
    },
    bottomSymbols: {
      all_rejections: allSymbols.bottom,
      spy_200_aligned: alignedSymbols.bottom,
    },
    trades,
  };

  const outPath = path.join(process.cwd(), "data", `dmc-levels-${startDate}-to-${endDate}.json`);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  const now = new Date().toISOString();
  const run = await storage.createBacktestRun({
    kind: "backtest",
    status: "completed",
    configJson: JSON.stringify(result.config),
    resultJson: JSON.stringify(result),
    summaryJson: JSON.stringify({
      totalTrades: result.summaries.byVariant.all_rejections.tradeCount,
      winRate: result.summaries.byVariant.all_rejections.winRatePct / 100,
      totalNetPnL: 0,
      expectancy: result.summaries.byVariant.all_rejections.averageTradeReturnPct,
      profitFactor: result.summaries.byVariant.all_rejections.profitFactor,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      byStrategy: result.summaries.byVariant,
    }),
    progressJson: JSON.stringify({ phase: "completed", progressPct: 100, message: `DMC proxy complete with ${trades.length} variant trades` }),
    errorMessage: null,
    createdAt: now,
    startedAt: now,
    completedAt: now,
    trainingGeneratedAt: null,
  }, 1);

  console.log(`[dmc] Saved JSON: ${outPath}`);
  console.log(`[dmc] Saved backtest_runs id: ${run.id}`);
  console.log(JSON.stringify({
    universe: result.universe,
    allRejections: result.summaries.byVariant.all_rejections,
    spyAligned: result.summaries.byVariant.spy_200_aligned,
    bySide: result.summaries.byVariantSide,
    byGroup: result.summaries.byVariantGroup,
  }, null, 2));
}

main().catch((error) => {
  console.error("[dmc] Fatal:", error);
  process.exit(1);
});
